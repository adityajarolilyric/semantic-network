import {
  ArrowRight,
  Boxes,
  FileText,
  Hash,
  KeyRound,
  Layers,
  MoreHorizontal,
  Pencil,
  Sigma,
  Table2,
  TableProperties,
} from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { metadataApi } from '../metadata/api'
import { PlanningResult, type DimensionTableStatus } from '../metadata/DimensionTablePanel'
import { RawDataPreview } from '../metadata/editors/RawDataPreview'
import { ViewSqlButton } from '../components/ViewSqlButton'
import type { ObjectDocument, ObjectInput, Snapshot } from '../metadata/types'
import {
  configuredRules,
  definitionFields,
  detailRelationships,
  fieldType,
  numberField,
  objectKeys,
  previewPath,
  readablePolicy,
  schemaPath,
  type DetailField,
} from './objectDetailsModel'

type DetailTab = 'attributes' | 'numbers' | 'preview' | 'definition'
export function ObjectDetails({
  object,
  version,
  data,
  base,
  baseId,
  dirty,
  editable,
  busy,
  onSelect,
  onDelete,
  children,
  enabled = true,
  startConfiguring = false,
}: {
  enabled?: boolean
  startConfiguring?: boolean
  object: ObjectInput
  version?: number
  data: Snapshot
  base: string
  baseId?: string | null
  dirty: boolean
  editable: boolean
  busy: boolean
  onSelect: (object: ObjectDocument) => void
  onDelete: () => void
  children: ReactNode
}) {
  const metric = object.kind === 'measure'
  const [active, setActive] = useState<DetailTab>(
    metric || !version || startConfiguring ? 'definition' : 'attributes',
  )
  const [configuring, setConfiguring] = useState(!version || startConfiguring)
  const [schema, setSchema] = useState<DetailField[]>(() => definitionFields(object, data))
  const [schemaError, setSchemaError] = useState('')
  const [schemaLoading, setSchemaLoading] = useState(false)
  const [preview, setPreview] = useState<DimensionTableStatus | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewTick, refreshPreview] = useState(0)
  const formArea = useRef<HTMLDivElement>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const tabId = useId()
  const signature = JSON.stringify(object)
  const schemaUrl = !enabled
    ? null
    : object.kind === 'measure'
      ? object.definition.measureType === 'referenced'
        ? '/transactions/' + object.definition.transactionId + '/schema'
        : null
      : schemaPath(object, data)
  const previewUrl = previewPath(object, data)
  const keys = objectKeys(object, data)
  const relations = detailRelationships(object, data, baseId)
  const rules = configuredRules(object)
  const sourceId =
    object.kind === 'transaction' || object.kind === 'dimensionMembers'
      ? object.definition.sourceId
      : object.kind === 'dimension' && object.definition.population.operation === 'source'
        ? object.definition.population.sourceId
        : undefined
  const source = data.sources.find((s) => s.objectId === sourceId)
  const transactionId =
    object.kind === 'measure' && object.definition.measureType === 'referenced'
      ? object.definition.transactionId
      : undefined
  const valueTransaction = transactionId
    ? data.transactions.find((t) => t.objectId === transactionId)
    : undefined
  const valueSource = data.sources.find((s) => s.objectId === valueTransaction?.definition.sourceId)
  const label = metric ? 'Metric' : object.kind === 'transaction' ? 'Transaction' : 'Dimension'
  const Icon = metric ? Sigma : object.kind === 'transaction' ? TableProperties : Boxes
  useEffect(() => {
    setPreview(null)
    setPreviewError('')
    setSchema(definitionFields(object, data))
    setSchemaError('')
    if (!version || !schemaUrl) return
    const controller = new AbortController()
    setSchemaLoading(true)
    void metadataApi
      .request<{ columns: DetailField[] }>(
        base + schemaUrl,
        'GET',
        undefined,
        undefined,
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setSchema(result.columns)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setSchemaError(error.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setSchemaLoading(false)
      })
    return () => controller.abort()
  }, [base, schemaUrl, signature, version])
  useEffect(() => {
    if (active !== 'preview' || dirty || !version) return
    const controller = new AbortController()
    setPreviewLoading(true)
    setPreviewError('')
    setPreview(null)
    void metadataApi
      .request<DimensionTableStatus & { unavailable?: Record<string, { message: string }> }>(
        base + previewUrl,
        'GET',
        undefined,
        undefined,
        controller.signal,
      )
      .then((result) => {
        if (controller.signal.aborted) return
        if (
          ['not_built', 'stale', 'failed', 'building'].includes(result.state) ||
          result.rowCount === null
        )
          throw new Error(
            metric
              ? 'Build Semantic Network in Decision View to make this metric available.'
              : 'This output is not ready. Open Definition to review its configuration and save it.',
          )
        if (metric) {
          const own = result.columns.findIndex(
            (c) => c.columnId === object.objectId || c.name === object.name,
          )
          if (own < 0 || result.unavailable?.[object.objectId])
            throw new Error(
              result.unavailable?.[object.objectId]?.message ??
                'This metric is not materialised at its output grain. Build Semantic Network in Decision View.',
            )
          const others = new Set(
            data.measures
              .filter((m) => m.objectId !== object.objectId)
              .flatMap((m) => [m.objectId, m.name]),
          )
          const indices = result.columns
            .map((c, index) => ({ c, index }))
            .filter(
              ({ c, index }) => index === own || (!others.has(c.columnId) && !others.has(c.name)),
            )
            .map(({ index }) => index)
          setPreview({
            ...result,
            columns: indices.map((i) => result.columns[i]),
            rows: result.rows.slice(0, 50).map((row) => indices.map((i) => row[i])),
          })
        } else setPreview({ ...result, rows: result.rows.slice(0, 50) })
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPreviewError(error.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewLoading(false)
      })
    return () => controller.abort()
  }, [active, base, previewUrl, version, dirty, previewTick])
  if (!enabled) return <>{children}</>
  function configure(field?: string) {
    setActive('definition')
    setConfiguring(true)
    requestAnimationFrame(() => {
      const labels = [...(formArea.current?.querySelectorAll<HTMLLabelElement>('label[for]') ?? [])]
      const target = labels.find((l) => l.textContent?.trim() === field)
      if (target?.htmlFor) document.getElementById(target.htmlFor)?.focus()
    })
  }
  const numeric = schema.filter((c) => numberField(c) && !keys.includes(c.name))
  const attributes = schema.filter((c) => !numberField(c) || keys.includes(c.name))
  const tabOptions = !version
    ? [{ id: 'definition' as const, label: 'Definition', icon: FileText }]
    : metric
      ? [
          { id: 'definition' as const, label: 'Definition', icon: FileText },
          { id: 'preview' as const, label: 'Preview', icon: Table2 },
        ]
      : [
          {
            id: 'attributes' as const,
            label: 'Attributes',
            icon: Layers,
            count: attributes.length,
          },
          { id: 'numbers' as const, label: 'Number fields', icon: Hash, count: numeric.length },
          { id: 'preview' as const, label: 'Preview', icon: Table2 },
          { id: 'definition' as const, label: 'Definition', icon: FileText },
        ]
  const metricDefinition = object.kind === 'measure' ? object.definition : null
  const metricsUsed = relations.consumers.filter((item) => item.node.kind === 'measure')
  const entitiesUsed = relations.consumers.filter((item) => item.node.kind !== 'measure')
  function relationList(items: typeof relations.inputs, empty: string) {
    return items.length ? (
      <ul>
        {items.map(({ node, object: related }) => (
          <li key={node.id}>
            <span className={'related-icon ' + node.kind}>
              {node.kind === 'measure' ? <Sigma size={13} /> : <Boxes size={13} />}
            </span>
            <div>
              {related && related.kind !== 'source' ? (
                <button type="button" onClick={() => onSelect(related)}>
                  {node.name}
                </button>
              ) : (
                <strong>{node.name}</strong>
              )}
              <small>{node.subtitle}</small>
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <p>{empty}</p>
    )
  }
  return (
    <section
      className={'object-details ' + (metric ? 'metric-details' : 'entity-details')}
      aria-label="Object details"
    >
      <header className="object-detail-heading">
        <span
          className={
            'object-detail-icon ' +
            (metric ? 'metric' : object.kind === 'transaction' ? 'records' : 'entity')
          }
        >
          <Icon size={23} />
        </span>
        <div>
          <span className="object-detail-kind">{label}</span>
          <h2>{object.name || `New ${label.toLowerCase()}`}</h2>
          <button
            type="button"
            disabled={!editable || busy}
            className="object-description"
            onClick={() => configure('Description')}
          >
            {object.description || 'Add a description'}
          </button>
        </div>
        <div className="object-detail-actions">
          {configuring && !version ? (
            <span className="new-definition-label">New draft</span>
          ) : configuring ? (
            <button
              type="button"
              className="secondary-button"
              onClick={() => setConfiguring(false)}
            >
              Back to overview
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={busy}
              onClick={() => configure()}
            >
              <Pencil size={13} />
              {editable ? 'Edit definition' : 'View definition'}
            </button>
          )}
          {version && editable && (
            <details className="object-menu">
              <summary aria-label="Object actions">
                <MoreHorizontal size={18} />
              </summary>
              <button type="button" className="meta-danger" disabled={busy} onClick={onDelete}>
                Delete definition
              </button>
            </details>
          )}
        </div>
      </header>
      {!!version && (
        <div className="object-facts">
          <div>
            <small>From</small>
            <div className="object-source-path">
              <span>
                {metricDefinition?.measureType === 'calculated'
                  ? 'Calculated formula'
                  : metricDefinition?.measureType === 'referenced'
                    ? (data.transactions.find((t) => t.objectId === metricDefinition.transactionId)
                        ?.name ?? 'Transactions')
                    : (source?.name ??
                      (relations.inputs.map((i) => i.node.name).join(' + ') ||
                        'Choose starting data'))}
              </span>
              <ArrowRight size={14} />
              <strong>{object.name || 'New object'}</strong>
            </div>
          </div>
          <div>
            <small>{metric ? 'Output keys' : 'Keys'}</small>
            <div className="object-key-list">
              {keys.length ? (
                keys.slice(0, 3).map((key) => (
                  <span key={key}>
                    <KeyRound size={12} />
                    {key}
                  </span>
                ))
              ) : (
                <span>Not selected</span>
              )}
              {keys.length > 3 && (
                <details>
                  <summary>+{keys.length - 3} more</summary>
                  <p>{keys.slice(3).join(', ')}</p>
                </details>
              )}
            </div>
          </div>
          <div>
            <small>{metric ? 'Aggregation' : 'Transformations'}</small>
            <strong>
              {metricDefinition
                ? metricDefinition.aggregation
                  ? readablePolicy(metricDefinition.aggregation.nonTime)
                  : 'Inputs first, then formula'
                : rules.join(' · ') || 'None'}
            </strong>
          </div>
        </div>
      )}
      {dirty && (
        <div className="detail-draft-note" role="status">
          {version
            ? 'You have unsaved changes. Overview and preview describe the saved definition.'
            : 'New draft · not saved.'}
        </div>
      )}
      <div className={'object-detail-body' + (!version ? ' new-definition' : '')}>
        <div className="object-detail-main">
          <div className="object-detail-tabs" role="tablist" aria-label="Object sections">
            {tabOptions.map((tab, index) => (
              <button
                ref={(node) => {
                  tabs.current[index] = node
                }}
                type="button"
                role="tab"
                id={`${tabId}-${tab.id}`}
                aria-controls={`${tabId}-panel`}
                aria-selected={active === tab.id}
                tabIndex={active === tab.id ? 0 : -1}
                key={tab.id}
                onClick={() => {
                  setActive(tab.id)
                  setConfiguring(false)
                }}
                onKeyDown={(event) => {
                  const next =
                    event.key === 'ArrowRight'
                      ? (index + 1) % tabOptions.length
                      : event.key === 'ArrowLeft'
                        ? (index + tabOptions.length - 1) % tabOptions.length
                        : event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? tabOptions.length - 1
                            : null
                  if (next === null) return
                  event.preventDefault()
                  setActive(tabOptions[next].id)
                  setConfiguring(false)
                  tabs.current[next]?.focus()
                }}
              >
                <tab.icon size={15} />
                {tab.label}
                {'count' in tab && <small>{tab.count}</small>}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`${tabId}-panel`}
            aria-labelledby={`${tabId}-${active}`}
            className="object-detail-panel"
          >
            {(active === 'attributes' || active === 'numbers') && (
              <>
                <div className="field-table-heading">
                  <span>
                    {active === 'attributes'
                      ? 'Identifiers and descriptive information'
                      : 'Numeric fields available in this output'}
                  </span>
                  {editable && (
                    <button type="button" onClick={() => configure()}>
                      Configure fields <Pencil size={12} />
                    </button>
                  )}
                </div>
                {schemaLoading && <p role="status">Loading semantic fields…</p>}
                {schemaError && (
                  <p role="alert" className="meta-error">
                    {schemaError}
                  </p>
                )}
                <div className="semantic-fields-scroll">
                  <table className="semantic-fields-table">
                    <thead>
                      <tr>
                        <th>Field</th>
                        <th>Type</th>
                        <th>Display name</th>
                        <th>Role</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(active === 'attributes' ? attributes : numeric).map((field) => (
                        <tr key={field.columnId}>
                          <td>
                            <strong>{field.name}</strong>
                            {keys.includes(field.name) && <KeyRound size={12} />}
                          </td>
                          <td>{fieldType(field.physicalType)}</td>
                          <td>{field.displayName || field.name}</td>
                          <td>
                            <span
                              className={'field-role ' + (keys.includes(field.name) ? 'key' : '')}
                            >
                              {keys.includes(field.name) ? 'Key' : 'Attribute'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!schemaLoading && !(active === 'attributes' ? attributes : numeric).length && (
                  <p className="object-detail-empty">
                    {active === 'numbers'
                      ? 'No numeric fields in this semantic output.'
                      : 'No attributes are available yet. Configure the definition to select fields.'}
                  </p>
                )}
              </>
            )}
            {active === 'definition' && !configuring && (
              <div className="definition-facts">
                {metricDefinition ? (
                  <>
                    <div>
                      <span>
                        {metricDefinition.measureType === 'referenced' ? 'Source' : 'Formula'}
                      </span>
                      <strong>
                        {metricDefinition.measureType === 'referenced'
                          ? `${valueTransaction?.name ?? 'Transactions'} · ${schema.find((c) => c.columnId === metricDefinition.valueColumnId)?.name ?? valueSource?.definition.columns.find((c) => c.columnId === metricDefinition.valueColumnId)?.name ?? 'Selected value field'}`
                          : metricDefinition.formula.displayText || 'Formula not configured'}
                      </strong>
                    </div>
                    {metricDefinition.measureType === 'calculated' && (
                      <div>
                        <span>Calculation</span>
                        <strong>
                          {metricDefinition.calculationType === 'AggregateFirst'
                            ? 'Aggregate inputs, then calculate'
                            : 'Calculate each row, then aggregate'}
                        </strong>
                      </div>
                    )}
                    {metricDefinition.aggregation && (
                      <>
                        <div>
                          <span>Across items</span>
                          <strong>{readablePolicy(metricDefinition.aggregation.nonTime)}</strong>
                        </div>
                        <div>
                          <span>Over time</span>
                          <strong>{readablePolicy(metricDefinition.aggregation.time)}</strong>
                        </div>
                        <div>
                          <span>Null inputs</span>
                          <strong>
                            {readablePolicy(metricDefinition.aggregation.nullInputPolicy)}
                          </strong>
                        </div>
                        <div>
                          <span>All values missing</span>
                          <strong>
                            {metricDefinition.aggregation.allNullResult === 'zero'
                              ? 'Use zero'
                              : 'Leave empty'}
                          </strong>
                        </div>
                      </>
                    )}
                    {'missingTransactionValue' in metricDefinition && (
                      <div>
                        <span>Missing record values</span>
                        <strong>
                          {metricDefinition.missingTransactionValue === 'zero'
                            ? 'Use zero'
                            : 'Leave empty'}
                        </strong>
                      </div>
                    )}
                    <div>
                      <span>Planning edits</span>
                      <strong>
                        {metricDefinition.editable ? 'Editable at supported grains' : 'Read only'}
                      </strong>
                    </div>
                    {metricDefinition.editable && (
                      <div>
                        <span>When a planner changes a total</span>
                        <strong>
                          {readablePolicy(metricDefinition.allocation?.mode ?? 'none')}
                        </strong>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div>
                      <span>Population</span>
                      <strong>
                        {object.kind === 'dimension'
                          ? object.definition.population.operation === 'cartesian_product'
                            ? 'Combine existing business lists'
                            : object.definition.population.operation === 'distinct_projection'
                              ? 'Group an existing business list'
                              : 'From a source table'
                          : object.kind === 'transaction'
                            ? 'Records from a source table'
                            : 'From a source table'}
                      </strong>
                    </div>
                    <div>
                      <span>Row identifiers</span>
                      <strong>{keys.join(' · ') || 'Not selected'}</strong>
                    </div>
                    <div>
                      <span>Transformations</span>
                      <strong>{rules.join(' → ') || 'No transformations configured'}</strong>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  className="definition-edit-link"
                  disabled={busy}
                  onClick={() => configure()}
                >
                  <Pencil size={13} /> {editable ? 'Edit configuration' : 'View configuration'}
                </button>
              </div>
            )}
            {active === 'preview' && (
              <div className="object-preview-panel">
                {dirty || !version ? (
                  <div className="object-detail-empty">
                    <h3>Save your definition first</h3>
                    <p>
                      Preview reads the saved, transformed view. Save your changes before loading
                      it.
                    </p>
                    <button type="button" className="secondary-button" onClick={() => configure()}>
                      Return to definition
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="object-preview-actions">
                      <span>Saved output · up to 50 rows</span>
                      <ViewSqlButton
                        label="View Output SQL"
                        disabled={busy || previewLoading}
                        loadSql={(signal) =>
                          metadataApi.request(
                            base +
                              (metric
                                ? previewUrl.replace('?preview=true', '/output-sql')
                                : previewUrl + '?sql_only=true'),
                            'GET',
                            undefined,
                            undefined,
                            signal,
                          )
                        }
                      />
                    </div>
                    {previewLoading && <p role="status">Loading saved output…</p>}
                    {previewError && (
                      <p role="alert" className="meta-error">
                        {previewError}
                      </p>
                    )}
                    {preview && (
                      <PlanningResult
                        data={preview}
                        name={object.name}
                        onRefresh={() => refreshPreview((n) => n + 1)}
                      />
                    )}
                    {source && <RawDataPreview source={source} />}
                  </>
                )}
              </div>
            )}
            <div
              ref={formArea}
              hidden={active !== 'definition' || !configuring}
              className="object-detail-config"
            >
              {children}
            </div>
          </div>
        </div>
        {!!version && (
          <aside className="object-relations" aria-label="Object relationships">
            <h3>Used by</h3>
            <div className="relationship-counts">
              <span>
                Metrics <b>{metricsUsed.length}</b>
              </span>
              <span>
                Entities <b>{entitiesUsed.length}</b>
              </span>
            </div>
            {relationList(relations.consumers, 'No saved objects use this definition yet.')}
            <h3>Linked to</h3>
            {relationList(relations.inputs, 'No upstream links are configured.')}
          </aside>
        )}
      </div>
    </section>
  )
}
