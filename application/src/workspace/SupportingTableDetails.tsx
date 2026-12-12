import { useState } from 'react'
import { metadataApi } from '../metadata/api'
import { inputOf } from '../metadata/types'
import { FieldSelector } from '../metadata/editors/DimensionFieldSelection'
import { useDraftTracker } from './useDraftTracker'
import { Database } from 'lucide-react'
import type { Source, Envelope } from '../metadata/types'
import { RawDataPreview } from '../metadata/editors/RawDataPreview'
import { fieldType } from './objectDetailsModel'

export function SupportingTableDetails({
  source,
  base,
  onSaved,
  onDirty,
  readOnly = false,
  version,
}: {
  source: Source
  base?: string
  onSaved?: (source: Source & Envelope) => void
  onDirty?: (dirty: boolean) => void
  readOnly?: boolean
  version?: number
}) {
  const [keys, setKeys] = useState(source.definition.keyColumns)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useDraftTracker(keys, source.definition.keyColumns, onDirty)
  const changed = JSON.stringify(keys) !== JSON.stringify(source.definition.keyColumns)
  async function saveKeys() {
    if (!base || !version || !keys.length) return
    setBusy(true)
    setError('')
    try {
      const saved = await metadataApi.request<Source & Envelope>(
        base + '/sources/' + source.objectId,
        'PUT',
        {
          ...inputOf(source),
          definition: { ...source.definition, keyColumns: keys },
        },
        version,
      )
      onSaved?.(saved)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save primary keys.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="object-details supporting-details" aria-label="Supporting table details">
      <header className="object-detail-heading">
        <span className="object-detail-icon">
          <Database size={22} />
        </span>
        <div>
          <span className="object-detail-kind">Supporting table</span>
          <h2>{source.name}</h2>
          {source.description && <p>{source.description}</p>}
        </div>
      </header>
      <fieldset disabled={readOnly || busy} className="supporting-key-editor">
        <FieldSelector
          label="Primary keys"
          help="Key"
          optionPrefix=""
          dropdown
          placeholder="Define primary keys"
          options={source.definition.columns.map((column) => ({
            id: column.columnId,
            name: column.name,
            disabled: column.nullable,
          }))}
          selected={keys}
          onChange={setKeys}
        />
        {!keys.length && (
          <p className="meta-hint">Define the fields that uniquely identify a row.</p>
        )}
        {changed && (
          <div className="meta-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setKeys(source.definition.keyColumns)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={!base || !version || !keys.length}
              onClick={() => void saveKeys()}
            >
              {busy ? 'Saving…' : 'Save keys'}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="meta-error">
            {error}
          </p>
        )}
      </fieldset>
      <div className="semantic-fields-scroll">
        <table className="semantic-fields-table">
          <thead>
            <tr>
              <th>Field</th>
              <th>Type</th>
              <th>Nullable</th>
            </tr>
          </thead>
          <tbody>
            {source.definition.columns.map((column) => (
              <tr key={column.columnId}>
                <td>
                  <strong>{column.name}</strong>
                </td>
                <td>{fieldType(column.physicalType)}</td>
                <td>{column.nullable ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RawDataPreview source={source} />
    </section>
  )
}
