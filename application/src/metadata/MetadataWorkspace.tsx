import { WorkspaceOverview } from '../workspace/WorkspaceOverview'
import { ObjectCollection } from '../workspace/ObjectCollection'
import { ModelExplorer, objectTab } from '../workspace/ModelExplorer'
import { ObjectDetails } from '../workspace/ObjectDetails'
import { UnsavedChangesDialog } from '../workspace/UnsavedChangesDialog'
import { CategoryDialog } from '../workspace/CategoryDialog'
import { sourceCategory, type TableCategory } from '../workspace/tableCategories'
import { SupportingTableDetails } from '../workspace/SupportingTableDetails'
import { materialisationCatalog } from './grainCatalog'
import { dimensionCatalog, dimensionGrain } from './dimensionCatalog'
import { QuickCalculatedMeasure } from './QuickCalculatedMeasure'
import { DecisionViewNetwork } from './DecisionViewNetwork'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type { TableManagement } from '../components/TableCatalog'
import { ApiError } from '../lib/api'
import { metadataApi } from './api'
import { useMetadata } from './useMetadata'
import {
  identity,
  effectiveSnapshot,
  inputOf,
  type DimensionMembers,
  type Kind,
  type Measure,
  type ObjectDocument,
  type ObjectInput,
  type Dimension,
  type Report,
  type Revision,
  type Transaction,
  type Source,
} from './types'
import { Check, Select } from './editors/Fields'
import { ManagedTableEditor } from './editors/ManagedTableEditor'
import { DimensionMembersEditor } from './editors/DimensionMembersEditor'
import { DimensionEditor } from './editors/DimensionEditor'
import { TransactionEditor } from './editors/TransactionEditor'
import { MeasureEditor, defaultAggregation } from './editors/MeasureEditor'
const ContextGraphPanel = lazy(() => import('./contextGraph/ContextGraphPanel'))

export type Tab =
  | 'overview'
  | 'sources'
  | 'managed'
  | 'dimensions'
  | 'levels'
  | 'transactions'
  | 'supporting'
  | 'measures'
  | 'decision-view'
  | 'context-graph'
export const tabs: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'sources', label: 'Data library' },
  { id: 'managed', label: 'Managed Tables' },
  { id: 'dimensions', label: 'Dimensions' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'supporting', label: 'Supporting Tables' },
  { id: 'measures', label: 'Metrics & calculations' },
  { id: 'decision-view', label: 'Decision View' },
  { id: 'context-graph', label: 'Relationship map' },
]
const tabKind: Partial<Record<Tab, Kind>> = {
  managed: 'source',
  dimensions: 'dimensionMembers',
  levels: 'dimension',
  transactions: 'transaction',
  supporting: 'source',
  measures: 'measure',
}
function newObject(kind: Exclude<Kind, 'source'>): ObjectInput {
  const common = { ...identity(kind), displayName: '' }
  if (kind === 'dimensionMembers')
    return {
      ...common,
      kind,
      isTimeDim: false,
      definition: {
        sourceId: '',
        columns: [],
        keyColumnIds: [],
        labelColumnId: '',
        attributeColumnIds: [],
        time: null,
      },
    }
  if (kind === 'dimension')
    return {
      ...common,
      kind,
      definition: {
        population: { operation: 'distinct_projection', sourceDimensionId: '' },
        grain: { keyIds: [], columns: [] },
        memberBindings: [],
      },
    }
  if (kind === 'transaction')
    return {
      ...common,
      kind,
      definition: {
        sourceId: '',
        dimensionId: null,
        grainColumnIds: [],
        mappingMode: 'direct',
        keyMappings: [],
        expectedRowsPerGrain: 'many',
        unmatchedGrainPolicy: 'reject',
      },
    }
  return {
    ...common,
    kind: 'measure',
    business: { unit: null, aliases: [] },
    definition: {
      measureType: 'referenced',
      transactionId: '',
      valueColumnId: '',
      nativeGrainId: '',
      resultType: { type: 'number', nullable: true },
      aggregation: defaultAggregation,
      missingTransactionValue: 'null',
      sourceNullPolicy: 'preserve',
      allocation: { mode: 'weighted_by_self' },
      editable: false,
    },
  }
}
export function MetadataWorkspace({
  tab,
  onTab,
  children,
  navigationGuard,
  explorerHost,
}: {
  tab: Tab
  onTab: (tab: Tab) => void
  children: (management: TableManagement) => ReactNode
  explorerHost?: HTMLElement | null
  navigationGuard?: RefObject<((tab: Tab) => void) | null>
}) {
  const meta = useMetadata()
  const [busy, setBusy] = useState(false)
  const [quickMeasure, setQuickMeasure] = useState(false)
  const [pendingManaged, setPendingManaged] = useState<Record<string, boolean>>({})
  useEffect(() => {
    if (!meta.loading && !meta.error)
      setPendingManaged((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([table, target]) =>
              meta.data.sources.some(
                (s) => s.definition.tableName === table && s.definition.inScope,
              ) !== target,
          ),
        ),
      )
  }, [meta.loading, meta.data, meta.error])
  const [error, setError] = useState('')
  const [errorReference, setErrorReference] = useState('')
  const [notice, setNotice] = useState('')
  const [report, setReport] = useState<Report | null>(null)
  const [editor, setEditor] = useState<{
    input: ObjectInput
    version?: number
    forceDirty?: boolean
  } | null>(null)
  const isWorkbench = ['dimensions', 'levels', 'transactions', 'measures', 'supporting'].includes(
    tab,
  )
  const [categoryEdit, setCategoryEdit] = useState<{
    source: Source
    category: TableCategory
  } | null>(null)
  const [draftDirty, setDraftDirty] = useState(false)
  const trackDirty = useCallback(
    (dirty: boolean) => setDraftDirty(dirty || !!editor?.forceDirty),
    [editor?.forceDirty],
  )
  const [pendingNavigation, setPendingNavigation] = useState<{ run: () => void } | null>(null)
  const pendingTreeAction = useRef<{ tab: Tab; run: () => void } | null>(null)
  function requestNavigation(action: () => void) {
    if (draftDirty) setPendingNavigation({ run: action })
    else action()
  }
  function navigateWithin(target: Tab, action: () => void) {
    requestNavigation(() => {
      setDraftDirty(false)
      setDeleteTarget(null)
      if (target === tab || (target === 'dimensions' && tab === 'levels')) action()
      else {
        pendingTreeAction.current = { tab: target, run: action }
        onTab(target)
      }
    })
  }
  function createIn(target: Tab) {
    if (target === 'supporting') {
      navigateWithin('sources', () => setEditor(null))
      return
    }
    navigateWithin(target, () => {
      setEditor(null)
      setError('')
      setNotice('')
      if (target === 'dimensions' || target === 'levels')
        setEditor({ input: newObject('dimensionMembers') })
      else if (target === 'measures') setEditor({ input: newObject('measure') })
      else setEditor({ input: newObject('transaction') })
    })
  }
  const editorRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (editor) editorRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [editor?.input.objectId])
  const [deleteTarget, setDeleteTarget] = useState<ObjectDocument | null>(null)
  const [showExcluded, setShowExcluded] = useState(false)
  const guided = true
  function beginEdit(o: ObjectDocument) {
    setError('')
    setDraftDirty(false)
    const owner = o.kind === 'dimensionMembers' ? dimensionGrain(meta.data, o.objectId) : undefined
    const customPopulation =
      owner &&
      (owner.definition.population.operation !== 'source' ||
        owner.definition.population.sourceId !== owner.memberCatalog?.sourceId)
    setEditor({
      input: customPopulation
        ? structuredClone(inputOf(owner))
        : o.kind === 'source'
          ? o
          : inputOf(o),
      version: o.version,
    })
  }
  const model = meta.model
  const revision = meta.revision
  const editable = revision?.approvalStatus === 'draft' && !meta.loading && !meta.error
  const materialisationGrains = materialisationCatalog(meta.data, revision?.baseDimensionId ?? null)
  const defaultGrainId =
    revision?.baseDimensionId ??
    meta.data.transactions[0]?.definition.dimensionId ??
    meta.data.transactions[0]?.effectiveGrainId ??
    materialisationGrains[0]?.objectId ??
    null
  const locked = busy || meta.loading
  useEffect(() => {
    setEditor(null)
    setQuickMeasure(false)
    setPendingManaged({})
    setDeleteTarget(null)
    setReport(null)
    setError('')
    setNotice('')
    setCategoryEdit(null)
    setDraftDirty(false)
    setPendingNavigation(null)
    if (pendingTreeAction.current?.tab === tab) {
      const action = pendingTreeAction.current.run
      pendingTreeAction.current = null
      action()
    }
  }, [tab, model?.modelId, revision?.revisionId])
  useEffect(() => {
    if (!draftDirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draftDirty])
  useEffect(() => {
    if (!navigationGuard || !draftDirty) return
    navigationGuard.current = (target) => requestNavigation(() => onTab(target))
    return () => {
      navigationGuard.current = null
    }
  }, [draftDirty, navigationGuard, onTab])
  function fail(error: unknown) {
    const message = error instanceof Error ? error.message : 'The operation failed.'
    const readable =
      error instanceof ApiError && error.code === 'duplicate_name'
        ? message
        : Object.values(meta.data)
            .flat()
            .reduce((text, o) => text.replaceAll(o.objectId, o.name), message)
    setError(readable)
    setErrorReference(error instanceof ApiError ? (error.requestId ?? '') : '')
  }
  async function run(task: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await task()
      setNotice(success)
      setReport(null)
      meta.refresh()
      return true
    } catch (error) {
      fail(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  async function persistEditor(input: ObjectInput, close: boolean) {
    if (!model || !revision || !editor) return
    let saved: ObjectDocument | undefined
    const ok = await run(async () => {
      if (input.kind === 'dimension' && input.definition.population.operation !== 'source') {
        const base = metadataApi.scope(model.modelId, revision.revisionId)
        await metadataApi.managedOperation(base + '/dimensions/save-and-build', {
          definition: inputOf(input),
          expectedVersion: editor.version ?? null,
        })
        saved = await metadataApi.request<ObjectDocument>(base + '/dimensions/' + input.objectId)
      } else
        saved = await metadataApi.save(
          model.modelId,
          revision.revisionId,
          inputOf(input),
          editor.version,
        )
    }, 'Changes saved.')
    if (!ok || !saved) throw new Error('Save failed. Correct the error before Preview.')
    setDraftDirty(false)
    if (close && !isWorkbench) setEditor(null)
    else {
      // Source-member creation returns its owning Dimension document. Keep the
      // current authoring facade while advancing its authoritative version.
      setEditor({ input: inputOf(input), version: saved.version })
    }
  }
  async function save(input: ObjectInput) {
    try {
      await persistEditor(input, true)
    } catch {
      /* run() displays the save error */
    }
  }
  async function createQuickMeasure(measure: Measure) {
    if (!model || !revision || !editable || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    let saved = false
    try {
      await metadataApi.save(model.modelId, revision.revisionId, inputOf(measure))
      saved = true
      setQuickMeasure(false)
      const base = metadataApi.scope(model.modelId, revision.revisionId)
      const current = await metadataApi.request<Revision>(base)
      await metadataApi.managedOperation(
        base + '/measures/execution/build',
        { mode: 'incremental' },
        current.version,
      )
      setNotice('Calculated measure created and materialised. Select it under Values.')
    } catch (error) {
      if (!saved) throw error
      fail(
        new Error(
          'Measure saved, but materialisation failed. Retry Build Semantic Network in Decision View.\n' +
            (error instanceof Error ? error.message : 'Build failed.'),
        ),
      )
    } finally {
      setBusy(false)
      meta.refresh()
    }
  }
  const all = Object.values(meta.data).flat() as ObjectDocument[]
  const kind = tabKind[tab]
  const objects =
    tab === 'supporting'
      ? meta.data.sources.filter(
          (s) => s.definition.inScope && sourceCategory(s, meta.data) === 'supporting',
        )
      : tab === 'dimensions' || tab === 'levels'
        ? dimensionCatalog(meta.data)
        : all.filter(
            (o) => o.kind === kind && (o.kind !== 'source' || showExcluded || o.definition.inScope),
          )
  const management: TableManagement = {
    categories: Object.fromEntries(
      meta.data.sources.map((s) => {
        const category = sourceCategory(s, meta.data)
        return [
          s.definition.tableName,
          s.definition.category ?? (category === 'multiple' ? 'multiple' : `auto_${category}`),
        ]
      }),
    ),
    onCategoryChange: (table, category) => {
      const source = meta.data.sources.find((s) => s.definition.tableName === table)
      if (source) setCategoryEdit({ source, category })
    },
    onImported: meta.refresh,
    pending: pendingManaged,
    managed: new Set(
      meta.data.sources.filter((s) => s.definition.inScope).map((s) => s.definition.tableName),
    ),
    disabled: !editable || locked,
    onChange: (tableName, inScope) => {
      setPendingManaged((current) => ({ ...current, [tableName]: inScope }))
      const source = meta.data.sources.find((s) => s.definition.tableName === tableName)
      void run(
        async () => {
          const base = metadataApi.scope(model!.modelId, revision!.revisionId)
          if (inScope)
            await metadataApi.managedOperation(base + '/managed-tables/enable', { tableName })
          else if (source?.managed)
            await metadataApi.request(
              base + '/managed-tables/' + source.objectId + '/disable',
              'POST',
              undefined,
              source.managed.version,
            )
          else if (source)
            await metadataApi.save(
              model!.modelId,
              revision!.revisionId,
              { ...inputOf(source), definition: { ...source.definition, inScope: false } },
              source.version,
            )
        },
        inScope ? 'Table is now managed.' : 'Table removed from managed scope.',
      ).then((ok) => {
        if (!ok)
          setPendingManaged((current) => {
            const next = { ...current }
            delete next[tableName]
            return next
          })
      })
    },
  }
  const common = {
    data: effectiveSnapshot(meta.data),
    guided,
    onDirty: trackDirty,
    editing: !!editor?.version,
    onCancel: () =>
      requestNavigation(() => {
        setEditor(null)
        setDraftDirty(false)
      }),
    busy,
    onSaveForPreview: (input: ObjectInput) => persistEditor(input, false),
  }
  return (
    <ModelExplorer
      portalTarget={explorerHost}
      data={meta.data}
      activeTab={tab}
      selectedId={editor?.input.objectId}
      baseId={revision?.baseDimensionId}
      disabled={locked}
      editable={!!editable}
      onCreate={createIn}
      onSelect={(object) => {
        const ownerId =
          object.kind === 'dimensionMembers'
            ? dimensionGrain(meta.data, object.objectId)?.objectId
            : undefined
        if (
          editor?.input.objectId === object.objectId ||
          (ownerId && editor?.input.objectId === ownerId)
        )
          return
        navigateWithin(objectTab(object), () => beginEdit(object))
      }}
    >
      {categoryEdit && model && revision && (
        <CategoryDialog
          key={categoryEdit.source.objectId + categoryEdit.category}
          source={categoryEdit.source}
          category={categoryEdit.category}
          base={metadataApi.scope(model.modelId, revision.revisionId)}
          onClose={() => setCategoryEdit(null)}
          onChanged={meta.refresh}
          onSaved={(warnings) => {
            setCategoryEdit(null)
            setNotice(warnings.length ? warnings.join('\n') : 'Category saved.')
            meta.refresh()
          }}
        />
      )}
      {tab === 'sources' &&
        editable &&
        (revision.metadataContractVersion === 1 ||
          meta.data.sources.some(
            (source) => source.definition.inScope && !source.managed?.ready,
          )) && (
          <section className="meta-context" aria-label="Source actions">
            <div className="meta-toolbar">
              <button
                className="secondary-button"
                disabled={locked}
                onClick={() =>
                  void run(async () => {
                    const base = metadataApi.scope(model!.modelId, revision.revisionId)
                    for (const source of meta.data.sources.filter(
                      (s) => s.definition.inScope && !s.managed?.ready,
                    ))
                      await metadataApi.managedOperation(base + '/managed-tables/enable', {
                        tableName: source.definition.tableName,
                      })
                    const latest = await metadataApi.request<Revision>(base)
                    await metadataApi.request(
                      base + '/managed-tables/upgrade-contract',
                      'POST',
                      undefined,
                      latest.version,
                    )
                  }, 'Managed views initialized. This draft now uses the engine contract.')
                }
              >
                Initialize managed views
              </button>
            </div>
          </section>
        )}
      {meta.error && (
        <div className="meta-error" role="alert">
          {meta.error}
          <button className="secondary-button" onClick={meta.refresh}>
            Retry metadata
          </button>
        </div>
      )}
      {revision && tab === 'sources' && (
        <details className="metadata-validation-tools">
          <summary>
            Data validation<span>{all.length} saved definitions</span>
          </summary>
          <section className="meta-revision">
            <div>
              <span className={'meta-badge ' + revision.approvalStatus}>
                {revision.approvalStatus}
              </span>
              <span> {all.length} objects</span>
            </div>
            {tab === 'sources' && (
              <div className="meta-toolbar">
                <button
                  className="secondary-button"
                  disabled={locked}
                  onClick={async () => {
                    setBusy(true)
                    setError('')
                    try {
                      setReport(await metadataApi.validate(model!.modelId, revision.revisionId))
                    } catch (e) {
                      fail(e)
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  Validate metadata
                </button>
              </div>
            )}
            {revision.approvalStatus === 'published' && (
              <p className="meta-hint">This saved revision is read-only.</p>
            )}
          </section>
        </details>
      )}
      {meta.loading && (
        <p className="meta-hint" role="status">
          Loading saved metadata…
        </p>
      )}
      {error && (
        <div className="meta-error" role="alert">
          {error}
          {errorReference && (
            <details className="error-technical-details">
              <summary>Technical details</summary>
              <code>Request ID: {errorReference}</code>
            </details>
          )}
          {error.includes('version') && (
            <p>Reload metadata and reopen the object before applying your changes.</p>
          )}
        </div>
      )}
      {notice && (
        <p className="meta-notice" role="status">
          {notice}
        </p>
      )}
      {report && (
        <section className="meta-card" aria-label="Validation results">
          <h2>{report.valid ? 'Metadata is valid' : 'Metadata needs attention'}</h2>
          {report.valid ? (
            <p className="meta-hint">
              Definition checks passed. Warehouse data uniqueness and coverage have not been
              verified.
            </p>
          ) : (
            <ul>
              {report.diagnostics.map((d, i) => (
                <li key={i}>
                  {d.objectId && (
                    <strong>
                      {all.find((o) => o.objectId === d.objectId)?.name ?? 'Definition'}:{' '}
                    </strong>
                  )}
                  {all.reduce((message, o) => message.replaceAll(o.objectId, o.name), d.message)}
                  {d.path && <small> ({d.path})</small>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {quickMeasure && model && revision && defaultGrainId && (
        <QuickCalculatedMeasure
          data={meta.data}
          base={metadataApi.scope(model.modelId, revision.revisionId)}
          baseLevelId={defaultGrainId}
          busy={busy}
          onClose={() => setQuickMeasure(false)}
          onSave={createQuickMeasure}
        />
      )}
      {tab === 'overview' ? (
        <WorkspaceOverview
          data={meta.data}
          loading={meta.loading}
          onNavigate={onTab}
          onOpen={(object) => navigateWithin(objectTab(object), () => beginEdit(object))}
        />
      ) : tab === 'sources' ? (
        children(management)
      ) : tab === 'decision-view' ? (
        model && revision ? (
          <DecisionViewNetwork
            key={model.modelId + revision.revisionId}
            base={metadataApi.scope(model.modelId, revision.revisionId)}
            revisionVersion={revision.version}
            baseLevelId={revision.baseDimensionId}
            levels={materialisationGrains}
            measures={meta.data.measures}
            editable={!!editable && !locked}
            onBuilt={meta.refresh}
            onCreateMeasure={editable && defaultGrainId ? () => setQuickMeasure(true) : undefined}
            creatingMeasure={busy}
            onCommitted={(version) =>
              meta.updateRevisionVersion(model.modelId, revision.revisionId, version)
            }
          />
        ) : null
      ) : tab === 'context-graph' ? (
        model && revision ? (
          <Suspense
            fallback={
              <p className="meta-hint" role="status">
                Loading context graph…
              </p>
            }
          >
            <ContextGraphPanel
              key={model.modelId + ':' + revision.revisionId}
              data={meta.data}
              baseDimensionId={revision.baseDimensionId}
              base={metadataApi.scope(model.modelId, revision.revisionId)}
              revisionVersion={revision.version}
            />
          </Suspense>
        ) : null
      ) : (
        <>
          {pendingNavigation && (
            <UnsavedChangesDialog
              onStay={() => setPendingNavigation(null)}
              onDiscard={() => {
                const action = pendingNavigation.run
                setPendingNavigation(null)
                setDraftDirty(false)
                action()
              }}
            />
          )}
          {(!editor || isWorkbench) && (
            <>
              <div
                className={
                  tab === 'dimensions' || tab === 'levels'
                    ? 'meta-list-heading dimension-list-heading'
                    : 'meta-list-heading'
                }
              >
                {editable && (tab === 'dimensions' || tab === 'levels') && (
                  <details className="planning-defaults">
                    <summary>
                      Planning defaults <span>Base Dimension</span>
                    </summary>
                    <div className="dimension-base">
                      <Select
                        disabled={locked || draftDirty}
                        label="Base Dimension"
                        hint={
                          draftDirty
                            ? 'Save or cancel your dimension changes before changing the Base Dimension.'
                            : undefined
                        }
                        value={revision.baseDimensionId ?? ''}
                        items={[
                          { value: '__none', label: 'No base selected' },
                          ...dimensionCatalog(meta.data).map((l) => ({
                            value: dimensionGrain(meta.data, l.objectId)?.objectId ?? l.objectId,
                            label: l.name,
                          })),
                        ]}
                        required={false}
                        onChange={async (value) => {
                          await run(async () => {
                            let selected = value && value !== '__none' ? value : null
                            if (
                              selected &&
                              meta.data.dimensionMembers.some((d) => d.objectId === selected)
                            ) {
                              const grain = await metadataApi.request<Dimension>(
                                metadataApi.scope(model!.modelId, revision.revisionId) +
                                  '/dimension-members/' +
                                  selected +
                                  '/grain',
                                'POST',
                              )
                              selected = grain.objectId
                            }
                            const current = await metadataApi.request<Revision>(
                              metadataApi.scope(model!.modelId, revision.revisionId),
                            )
                            return metadataApi.request(
                              metadataApi.scope(model!.modelId, revision.revisionId),
                              'PUT',
                              {
                                baseDimensionId: selected,
                                changeReason: revision.changeReason,
                              },
                              current.version,
                            )
                          }, 'Base Dimension saved.')
                        }}
                      />
                    </div>
                  </details>
                )}
                <div className="meta-toolbar">
                  <button
                    className="secondary-button"
                    disabled={locked}
                    onClick={() =>
                      requestNavigation(() => {
                        setEditor(null)
                        setDraftDirty(false)
                        setReport(null)
                        setError('')
                        meta.refresh()
                      })
                    }
                  >
                    Reload metadata
                  </button>
                  {tab === 'managed' ? (
                    <button className="secondary-button" onClick={() => onTab('sources')}>
                      Choose managed tables
                    </button>
                  ) : (
                    kind && (
                      <button
                        className="primary-button"
                        disabled={!editable || locked}
                        onClick={() => {
                          if (isWorkbench) createIn(tab)
                          else setEditor({ input: newObject(kind as Exclude<Kind, 'source'>) })
                        }}
                      >
                        {tab === 'dimensions' || tab === 'levels'
                          ? 'Create Dimension'
                          : tab === 'measures'
                            ? 'Add metric'
                            : tab === 'transactions'
                              ? 'Create Transaction'
                              : tab === 'supporting'
                                ? 'Open Data Library'
                                : 'Create definition'}
                      </button>
                    )
                  )}
                </div>
              </div>
              {tab === 'managed' && (
                <Check
                  label="Show sources outside managed scope"
                  value={showExcluded}
                  onChange={setShowExcluded}
                />
              )}
              {!editor &&
                (isWorkbench ? (
                  <section className="explorer-welcome">
                    <span className="explorer-welcome-icon">
                      {tab === 'measures' ? '∑' : tab === 'transactions' ? '≡' : '◇'}
                    </span>
                    <h2>No object selected</h2>
                    <p>Select an object from navigation to view its definition.</p>
                    <div className="explorer-welcome-actions">
                      <button
                        className="primary-button"
                        disabled={!editable || locked}
                        onClick={() => createIn(tab)}
                      >
                        {tab === 'supporting'
                          ? 'Open Data Library'
                          : tab === 'transactions'
                            ? 'Create Transaction'
                            : tab === 'measures'
                              ? 'Create metric'
                              : 'Create Dimension'}
                      </button>
                      <span>Your saved objects stay organised on the left.</span>
                    </div>
                    <div className="explorer-workflow">
                      <span>
                        01 <strong>Choose your data</strong>
                      </span>
                      <span>
                        02 <strong>Explain the detail</strong>
                      </span>
                      <span>
                        03 <strong>Review and save</strong>
                      </span>
                    </div>
                  </section>
                ) : (
                  <ObjectCollection
                    objects={objects}
                    data={meta.data}
                    baseDimensionId={revision?.baseDimensionId}
                    editable={!!editable}
                    disabled={!!locked || !!editor}
                    onEdit={beginEdit}
                    onDelete={(object) => {
                      setError('')
                      setDeleteTarget(object)
                    }}
                  />
                ))}
            </>
          )}
          {deleteTarget && (
            <section className="meta-card">
              <h3>Delete {deleteTarget.name}?</h3>
              <p className="meta-hint">
                Only this semantic definition is removed. The physical table remains. Referenced
                definitions cannot be deleted.
              </p>
              <div className="meta-toolbar">
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => setDeleteTarget(null)}
                >
                  Cancel deletion
                </button>
                <button
                  className="meta-danger"
                  disabled={locked}
                  onClick={async () => {
                    const ok = await run(
                      () =>
                        metadataApi.remove(
                          model!.modelId,
                          revision!.revisionId,
                          deleteTarget.kind,
                          deleteTarget.objectId,
                          deleteTarget.version,
                        ),
                      'Definition deleted.',
                    )
                    if (ok) {
                      setDeleteTarget(null)
                      setEditor(null)
                      setDraftDirty(false)
                    }
                  }}
                >
                  Confirm deletion
                </button>
              </div>
            </section>
          )}
          {editor &&
            (tab === 'supporting' && editor.input.kind === 'source' ? (
              <SupportingTableDetails
                key={editor.input.objectId + ':' + editor.version}
                source={editor.input}
                version={editor.version}
                base={metadataApi.scope(model!.modelId, revision!.revisionId)}
                readOnly={!editable || locked}
                onDirty={trackDirty}
                onSaved={(source) => {
                  setDraftDirty(false)
                  setEditor({ input: source, version: source.version })
                  meta.refresh()
                }}
              />
            ) : (
              <ObjectDetails
                key={editor.input.objectId}
                enabled={isWorkbench && tab !== 'supporting'}
                object={
                  all.find(
                    (o) => o.objectId === editor.input.objectId && o.kind === editor.input.kind,
                  ) ?? editor.input
                }
                startConfiguring={!!editor.forceDirty}
                version={editor.version}
                data={meta.data}
                base={metadataApi.scope(model!.modelId, revision!.revisionId)}
                baseId={revision?.baseDimensionId}
                dirty={draftDirty}
                editable={!!editable}
                busy={locked}
                onSelect={(object) => navigateWithin(objectTab(object), () => beginEdit(object))}
                onDelete={() => {
                  const object = all.find((o) => o.objectId === editor.input.objectId)
                  if (object) setDeleteTarget(object)
                }}
              >
                <section
                  className="meta-card meta-editor"
                  ref={editorRef}
                  aria-label="Metadata editor"
                >
                  {isWorkbench && editor.version && (
                    <div className="inline-editor-status">
                      <span>{draftDirty ? 'Unsaved changes' : 'Saved definition'}</span>
                      {editable && (
                        <button
                          type="button"
                          className="text-button meta-danger"
                          disabled={locked}
                          onClick={() => {
                            const object = all.find((o) => o.objectId === editor.input.objectId)
                            if (object) setDeleteTarget(object)
                          }}
                        >
                          Delete definition
                        </button>
                      )}
                    </div>
                  )}
                  <div className="editor-workspace">
                    <div className="editor-form">
                      <fieldset
                        disabled={
                          busy ||
                          meta.loading ||
                          (!editable &&
                            editor.input.kind !== 'source' &&
                            editor.input.kind !== 'dimension')
                        }
                      >
                        {editor.input.kind === 'source' && (
                          <ManagedTableEditor
                            key={editor.input.objectId}
                            source={editor.input}
                            base={metadataApi.scope(model!.modelId, revision!.revisionId)}
                            busy={busy}
                            readOnly={!editable}
                            onSaved={meta.refresh}
                            onClose={() => setEditor(null)}
                          />
                        )}
                        {editor.input.kind === 'dimensionMembers' && (
                          <DimensionMembersEditor
                            key={editor.input.objectId}
                            base={metadataApi.scope(model!.modelId, revision!.revisionId)}
                            {...common}
                            initial={editor.input as DimensionMembers}
                            populationControl={(current) => (
                              <fieldset className="measure-type-control">
                                <legend>Population method</legend>
                                <div className="measure-type-switch">
                                  {(
                                    ['source', 'cartesian_product', 'distinct_projection'] as const
                                  ).map((operation) => (
                                    <label className="measure-type-option" key={operation}>
                                      <input
                                        type="radio"
                                        name="dimension-population"
                                        checked={operation === 'source'}
                                        onChange={() => {
                                          if (operation === 'source') return
                                          const owner = dimensionGrain(meta.data, current.objectId)
                                          const input = owner
                                            ? structuredClone(inputOf(owner))
                                            : (newObject('dimension') as Dimension)
                                          input.objectId = owner?.objectId ?? current.objectId
                                          input.name = current.name
                                          input.displayName = current.name
                                          input.description = current.description
                                          input.definition.population =
                                            operation === 'cartesian_product'
                                              ? { operation, factors: [] }
                                              : { operation, sourceDimensionId: '' }
                                          if (owner) {
                                            input.memberCatalog = current.definition
                                            input.isTimeDim = current.isTimeDim
                                          }
                                          input.definition.grain = { keyIds: [], columns: [] }
                                          input.definition.populationAttributes = []
                                          input.definition.memberBindings = []
                                          input.definition.filters = null
                                          setDraftDirty(true)
                                          setEditor({
                                            input,
                                            version: editor.version,
                                            forceDirty: true,
                                          })
                                        }}
                                      />
                                      <span>
                                        {operation === 'source'
                                          ? 'From a Table'
                                          : operation === 'cartesian_product'
                                            ? 'From Multiple Tables'
                                            : 'From Existing Dimension'}
                                      </span>
                                    </label>
                                  ))}
                                </div>
                              </fieldset>
                            )}
                            onSave={save}
                          />
                        )}
                        {editor.input.kind === 'dimension' && (
                          <DimensionEditor
                            key={editor.input.objectId}
                            {...common}
                            initial={editor.input as Dimension}
                            onSourcePopulation={
                              !editor.version
                                ? (current) => {
                                    const input = newObject('dimensionMembers') as DimensionMembers
                                    input.objectId = current.objectId
                                    input.name = current.name
                                    input.displayName = current.name
                                    input.description = current.description
                                    setEditor({ input, forceDirty: true })
                                  }
                                : undefined
                            }
                            savedVersion={editor.version}
                            readOnly={!editable}
                            onPersisted={(input, version, close) => {
                              setDraftDirty(false)
                              setEditor(close && !isWorkbench ? null : { input, version })
                              meta.refresh()
                            }}
                            base={metadataApi.scope(model!.modelId, revision!.revisionId)}
                            onSave={save}
                          />
                        )}
                        {editor.input.kind === 'transaction' && (
                          <TransactionEditor
                            key={editor.input.objectId}
                            base={metadataApi.scope(model!.modelId, revision!.revisionId)}
                            {...common}
                            initial={editor.input as Transaction}
                            onCreated={(transaction, close) => {
                              setDraftDirty(false)
                              setEditor((current) =>
                                current?.input.objectId === transaction.objectId
                                  ? close && !isWorkbench
                                    ? null
                                    : { input: inputOf(transaction), version: transaction.version }
                                  : current,
                              )
                              meta.refresh()
                              if (close) setNotice('Transaction created.')
                            }}
                            onSave={save}
                          />
                        )}
                        {editor.input.kind === 'measure' && (
                          <MeasureEditor
                            key={editor.input.objectId}
                            base={metadataApi.scope(model!.modelId, revision!.revisionId)}
                            baseLevelId={revision!.baseDimensionId}
                            {...common}
                            initial={editor.input as Measure}
                            onSave={save}
                          />
                        )}
                      </fieldset>
                      {!editable && (
                        <button className="secondary-button" onClick={() => setEditor(null)}>
                          Close view
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              </ObjectDetails>
            ))}
        </>
      )}
    </ModelExplorer>
  )
}
