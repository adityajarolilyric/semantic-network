import { useEffect, useRef, useState } from 'react'
import { metadataApi } from '../metadata/api'
import type { Source, SourceColumn } from '../metadata/types'
import { fieldType } from './objectDetailsModel'
import { categoryLabels, type TableCategory } from './tableCategories'

export type CategoryPlan = {
  category: TableCategory
  sourceVersion: number
  revisionVersion: number
  keyColumnIds: string[]
  keyOptions: SourceColumn[]
  requiresKeys: boolean
  remove: { name: string; kind: string; objectId: string }[]
  create: { name: string; kind: string; objectId: string }[]
  blockers: string[]
  canApply: boolean
}
export function CategoryDialog({
  source,
  category,
  base,
  onClose,
  onSaved,
  onChanged,
}: {
  source: Source
  category: TableCategory
  base: string
  onClose: () => void
  onSaved: (warnings: string[]) => void
  onChanged: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [keys, setKeys] = useState<string[] | undefined>()
  const [plan, setPlan] = useState<CategoryPlan | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [search, setSearch] = useState('')
  const key = JSON.stringify(keys)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    const timer = setTimeout(() => {
      void metadataApi
        .request<CategoryPlan>(
          base + '/sources/' + source.objectId + '/category/plan',
          'POST',
          { category, ...(keys ? { keyColumnIds: keys } : {}) },
          undefined,
          controller.signal,
        )
        .then((result) => {
          if (!controller.signal.aborted) {
            setPlan(result)
            if (keys === undefined) setKeys(result.keyColumnIds)
          }
        })
        .catch((e) => {
          if (!controller.signal.aborted) {
            setError(e.message)
            setLoading(false)
          }
        })
        .finally(() => {
          if (!controller.signal.aborted && keys !== undefined) setLoading(false)
        })
    }, 150)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [base, source.objectId, category, key, retry])
  async function apply() {
    if (!plan || loading || !plan.canApply) return
    setBusy(true)
    setError('')
    try {
      const result = await metadataApi.request<{ source: Source; warnings: string[] }>(
        base + '/sources/' + source.objectId + '/category',
        'PUT',
        { category, keyColumnIds: keys ?? [], expectedRevisionVersion: plan.revisionVersion },
        plan.sourceVersion,
      )
      onSaved(result.warnings)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Category change failed.')
      onChanged()
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="category-dialog"
      aria-labelledby="category-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <header>
        <div>
          <span>Table category</span>
          <h2 id="category-dialog-title">{source.name}</h2>
        </div>
        <strong>{categoryLabels[category]}</strong>
      </header>
      {loading && <p role="status">Checking metadata…</p>}
      {error && (
        <div className="meta-error" role="alert">
          {error}
          <button
            className="text-button"
            type="button"
            disabled={busy}
            onClick={() => setRetry((n) => n + 1)}
          >
            Check again
          </button>
        </div>
      )}
      {plan && (
        <>
          {plan.requiresKeys && (
            <fieldset disabled={busy}>
              <legend>
                {category === 'supporting'
                  ? 'Primary keys'
                  : category === 'dimension'
                    ? 'Dimension keys'
                    : 'Transaction grain keys'}
              </legend>
              {plan.keyOptions.length > 12 && (
                <input
                  className="category-key-search"
                  aria-label="Search key fields"
                  placeholder="Search fields…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              )}
              <div className="category-key-options">
                {plan.keyOptions
                  .filter((column) => column.name.toLowerCase().includes(search.toLowerCase()))
                  .map((column) => (
                    <label key={column.columnId}>
                      <input
                        type="checkbox"
                        checked={keys?.includes(column.columnId) ?? false}
                        disabled={
                          column.nullable ||
                          ((keys?.length ?? 0) >= 32 && !keys?.includes(column.columnId))
                        }
                        onChange={(e) => {
                          setLoading(true)
                          setKeys((current) =>
                            e.target.checked
                              ? [...(current ?? []), column.columnId]
                              : (current ?? []).filter((id) => id !== column.columnId),
                          )
                        }}
                      />
                      <span>
                        {column.name}
                        <small>{fieldType(column.physicalType)}</small>
                      </span>
                    </label>
                  ))}
              </div>
              <small>{keys?.length ?? 0}/32 keys selected</small>
            </fieldset>
          )}
          {plan.remove.length > 0 && (
            <section className="category-impact">
              <h3>Definitions to replace</h3>
              <ul>
                {plan.remove.map((object) => (
                  <li key={object.objectId}>
                    {object.name}
                    <small>{object.kind === 'dimension' ? 'Dimension' : 'Transaction'}</small>
                  </li>
                ))}
              </ul>
              <p>Existing semantic configuration is replaced. Source data stays unchanged.</p>
            </section>
          )}
          {plan.create.length > 0 && (
            <section className="category-impact">
              <h3>Definitions to create</h3>
              <ul>
                {plan.create.map((object) => (
                  <li key={object.objectId}>
                    {object.name}
                    <small>
                      {object.kind === 'dimension'
                        ? 'Dimension'
                        : object.kind === 'transaction'
                          ? 'Transaction'
                          : 'Measure'}
                    </small>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {category === 'supporting' && (
            <p className="category-summary">
              Supporting Tables retain source data without a Dimension, Transaction or measures.
            </p>
          )}
          {plan.blockers.length > 0 && (
            <section className="category-blockers" role="alert">
              <h3>Cannot change category</h3>
              <ul>
                {plan.blockers.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      <footer>
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy || loading || !!error || !plan?.canApply}
          onClick={() => void apply()}
        >
          {busy ? 'Applying…' : 'Apply category'}
        </button>
      </footer>
    </dialog>
  )
}
