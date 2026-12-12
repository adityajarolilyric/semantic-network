import {
  Boxes,
  CalendarDays,
  Calculator,
  MoreHorizontal,
  Pencil,
  Search,
  Sigma,
  TableProperties,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ObjectDocument, Snapshot } from '../metadata/types'
import { dimensionGrain } from '../metadata/dimensionCatalog'
import { definitionSummary } from './presentation'
export function ObjectCollection({
  objects,
  data,
  baseDimensionId,
  editable,
  disabled,
  onEdit,
  onDelete,
}: {
  objects: ObjectDocument[]
  data: Snapshot
  baseDimensionId?: string | null
  editable: boolean
  disabled: boolean
  onEdit: (object: ObjectDocument) => void
  onDelete: (object: ObjectDocument) => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('name')
  const category = objects[0]?.kind
  useEffect(() => {
    setQuery('')
    setFilter('all')
  }, [category])
  const options =
    category === 'measure'
      ? [
          ['all', 'All metrics'],
          ['referenced', 'From records'],
          ['calculated', 'Calculations'],
          ['editable', 'Editable'],
        ]
      : category === 'transaction'
        ? [
            ['all', 'All record sets'],
            ['linked', 'Connected to a list'],
            ['standalone', 'Own row identifiers'],
          ]
        : [
            ['all', 'All business lists'],
            ['source', 'Source-backed'],
            ['derived', 'Combined or grouped'],
          ]
  const matches = (o: ObjectDocument) =>
    filter === 'all' ||
    (filter === 'editable' && o.kind === 'measure' && o.definition.editable) ||
    (o.kind === 'measure' && o.definition.measureType === filter) ||
    (o.kind === 'transaction' &&
      (filter === 'linked' ? !!o.definition.dimensionId : !o.definition.dimensionId)) ||
    (o.kind === 'dimensionMembers' && filter === 'source') ||
    (o.kind === 'dimension' &&
      (filter === 'source'
        ? o.definition.population.operation === 'source'
        : o.definition.population.operation !== 'source'))
  const filtered = objects
    .filter(
      (o) =>
        matches(o) &&
        (o.name + ' ' + o.description + ' ' + definitionSummary(o, data))
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) =>
      sort === 'name' ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt),
    )
  return (
    <section className="object-collection" aria-label="Saved collection">
      <div className="collection-toolbar">
        <div className="collection-search">
          <Search size={16} />
          <label className="sr-only" htmlFor="collection-search">
            Search saved definitions
          </label>
          <input
            id="collection-search"
            placeholder="Search by name or source…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={14} />
            </button>
          )}
        </div>
        <div className="collection-filters">
          <label className="sr-only" htmlFor="collection-filter">
            Filter collection
          </label>
          <select id="collection-filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {options.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="collection-sort">
            Sort collection
          </label>
          <select id="collection-sort" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="name">Name A–Z</option>
            <option value="updated">Recently updated</option>
          </select>
        </div>
      </div>
      <div className="collection-count">
        {filtered.length} of {objects.length} saved definitions
      </div>
      <div className="meta-object-list">
        {filtered.map((o) => {
          const Icon =
            o.kind === 'measure'
              ? o.definition.measureType === 'calculated'
                ? Calculator
                : Sigma
              : o.kind === 'transaction'
                ? TableProperties
                : 'isTimeDim' in o && o.isTimeDim
                  ? CalendarDays
                  : Boxes
          const base =
            (o.kind === 'dimension' || o.kind === 'dimensionMembers') &&
            baseDimensionId === dimensionGrain(data, o.objectId)?.objectId
          return (
            <article className="meta-object-card" key={o.objectId}>
              <span className="object-type-icon">
                <Icon size={20} />
              </span>
              <div className="object-row-content">
                <h3>
                  {o.name}
                  {base && <span className="object-badge base">Base</span>}
                  {o.kind === 'measure' && o.definition.editable && (
                    <span className="object-badge editable">Editable</span>
                  )}
                </h3>
                <p>{definitionSummary(o, data)}</p>
                {o.description && <small>{o.description}</small>}
              </div>
              <div className="meta-toolbar object-row-actions">
                <button className="secondary-button" disabled={disabled} onClick={() => onEdit(o)}>
                  <Pencil size={13} />
                  {editable ? 'Edit' : 'View'}
                </button>
                {editable && (
                  <details className="row-overflow">
                    <summary aria-label={'More actions for ' + o.name}>
                      <MoreHorizontal size={19} />
                    </summary>
                    <div>
                      <button
                        className="meta-danger"
                        disabled={disabled}
                        onClick={() => onDelete(o)}
                      >
                        Delete
                      </button>
                    </div>
                  </details>
                )}
              </div>
            </article>
          )
        })}
      </div>
      {!filtered.length && (
        <div className="collection-empty">
          <Search size={25} />
          <h3>
            {objects.length
              ? 'No matching definitions'
              : 'Your collection is ready for its first item'}
          </h3>
          <p>
            {objects.length
              ? 'Try another search or clear the filters.'
              : 'Use the add button to choose what you want to set up.'}
          </p>
          {objects.length > 0 && (
            <button
              className="text-button"
              onClick={() => {
                setQuery('')
                setFilter('all')
              }}
            >
              Clear search and filters
            </button>
          )}
        </div>
      )}
    </section>
  )
}
