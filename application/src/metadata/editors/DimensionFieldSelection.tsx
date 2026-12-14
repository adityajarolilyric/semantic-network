import { ChevronDown, Search, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { FieldHelp } from '../../components/FieldHelp'
import type { DimensionMembers, SourceColumn } from '../types'

type Definition = DimensionMembers['definition']
type FieldOption = { id: string; name: string; disabled?: boolean }

export function FieldSelector({
  label,
  options,
  selected: selection,
  onChange,
  allLabel,
  help,
  optionPrefix,
  placeholder,
  dropdown = false,
}: {
  label: string
  options: FieldOption[]
  selected: string[]
  onChange: (ids: string[]) => void
  allLabel?: string
  help: string
  optionPrefix?: string
  placeholder?: string
  dropdown?: boolean
}) {
  const selected = selection.filter((id) => typeof id === 'string' && id.length > 0)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open || !dropdown) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, dropdown])
  const id = useId()
  const all =
    !!allLabel && options.length > 0 && options.every((option) => selected.includes(option.id))
  const matches = options.filter((option) =>
    option.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <div
      ref={root}
      className={'dimension-field-picker' + (dropdown ? ' is-dropdown' : '')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <div className="dimension-field-label" id={id + '-label'}>
        {label}
        <FieldHelp label={help} />
      </div>
      <div className="dimension-field-value">
        <div className="dimension-field-chips">
          {all ? (
            <span className="dimension-all-fields">{allLabel}</span>
          ) : selected.length ? (
            <>
              {selected.slice(0, 4).map((key) => (
                <span className="dimension-field-chip" key={key}>
                  <span>{options.find((option) => option.id === key)?.name ?? key}</span>
                  <button
                    type="button"
                    aria-label={
                      'Remove ' +
                      (options.find((option) => option.id === key)?.name ?? 'field') +
                      ' from ' +
                      label
                    }
                    title="Remove field"
                    onClick={() => onChange(selected.filter((item) => item !== key))}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
              {selected.length > 4 && (
                <span className="dimension-field-count">+{selected.length - 4} more</span>
              )}
            </>
          ) : (
            <span className="dimension-field-placeholder">
              {placeholder ?? (allLabel ? 'No additional attributes' : 'Choose one or more keys')}
            </span>
          )}
        </div>
        <button
          type="button"
          className="text-button"
          aria-expanded={open}
          aria-controls={id}
          ref={trigger}
          aria-label={'Edit ' + label}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Done' : all ? 'Exclude fields' : selected.length ? 'Edit' : 'Choose'}
          <ChevronDown size={13} />
        </button>
      </div>
      {open && (
        <div className="dimension-field-options" id={id} role="group" aria-label={label}>
          <label className="dimension-field-search">
            <Search size={14} />
            <input
              type="search"
              aria-label={'Search ' + label}
              placeholder="Find a field…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.preventDefault()
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setOpen(false)
                  setSearch('')
                }
              }}
            />
          </label>
          {!!allLabel && (
            <div className="dimension-field-bulk">
              <button
                type="button"
                className="text-button"
                onClick={() => onChange(options.map((option) => option.id))}
              >
                Include all
              </button>
              <button type="button" className="text-button" onClick={() => onChange([])}>
                Clear
              </button>
            </div>
          )}
          <div className="dimension-field-list">
            {matches.map((option) => (
              <label key={option.id}>
                <input
                  type="checkbox"
                  aria-label={
                    (optionPrefix ?? (allLabel ? 'Include attribute ' : 'Use key ')) + option.name
                  }
                  checked={selected.includes(option.id)}
                  disabled={option.disabled}
                  onChange={(event) =>
                    onChange(
                      event.target.checked
                        ? [...selected, option.id]
                        : selected.filter((key) => key !== option.id),
                    )
                  }
                />
                <span>{option.name}</span>
                {option.disabled && <small>Nullable · cannot be a key</small>}
              </label>
            ))}
            {!matches.length && (
              <p className="meta-hint">
                {options.length ? 'No matching fields.' : 'No additional fields.'}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function DimensionFieldSelection({
  value,
  sourceColumns,
  onChange,
}: {
  value: Definition
  sourceColumns: SourceColumn[]
  onChange: (patch: Partial<Definition>) => void
}) {
  const keys = new Set(value.keyColumnIds)
  const attributes = value.columns.filter((column) => !keys.has(column.columnId))
  return (
    <section className="dimension-field-selection" aria-label="Dimension fields">
      <div className="dimension-selection-fields">
        <FieldSelector
          label="Identify each record by"
          help="Key"
          options={value.columns.map((column) => ({
            id: column.columnId,
            name: column.name,
            disabled:
              sourceColumns.find((source) => source.columnId === column.sourceColumnId)?.nullable ??
              false,
          }))}
          selected={value.keyColumnIds}
          onChange={(keyColumnIds) =>
            onChange({
              keyColumnIds,
              attributeColumnIds: [...new Set([...value.attributeColumnIds, ...keyColumnIds])],
              labelColumnId: value.labelColumnId || keyColumnIds[0] || '',
            })
          }
        />
        <FieldSelector
          label="Include these attributes"
          help="Exposed"
          allLabel="All remaining fields"
          options={attributes.map((column) => ({ id: column.columnId, name: column.name }))}
          selected={attributes
            .filter((column) => value.attributeColumnIds.includes(column.columnId))
            .map((column) => column.columnId)}
          onChange={(attributeColumnIds) =>
            onChange({ attributeColumnIds: [...value.keyColumnIds, ...attributeColumnIds] })
          }
        />
      </div>
      <details
        className="dimension-rename-fields"
        onInvalidCapture={(event) => {
          event.currentTarget.open = true
        }}
      >
        <summary>Rename fields</summary>
        <div className="dimension-rename-list">
          {value.columns.map((column) => (
            <label key={column.columnId}>
              <span title={column.name}>{column.name}</span>
              <input
                aria-label={'Display name for ' + column.name}
                value={column.displayName}
                required
                maxLength={200}
                onChange={(event) =>
                  onChange({
                    columns: value.columns.map((item) =>
                      item.columnId === column.columnId
                        ? { ...item, displayName: event.target.value }
                        : item,
                    ),
                  })
                }
              />
            </label>
          ))}
        </div>
      </details>
    </section>
  )
}

/** Compact selector adapter for semantic output fields. */
export function CompactFields({
  label,
  items,
  selected,
  onChange,
  bulk = false,
  dropdown = false,
}: {
  label: string
  items: { value: string; label: string; disabled?: boolean }[]
  selected: string[]
  onChange: (ids: string[]) => void
  bulk?: boolean
  dropdown?: boolean
}) {
  return (
    <FieldSelector
      dropdown={dropdown}
      label={label}
      help={label}
      options={items.map((item) => ({ id: item.value, name: item.label, disabled: item.disabled }))}
      selected={selected}
      onChange={onChange}
      optionPrefix=""
      allLabel={bulk ? 'All available fields' : undefined}
    />
  )
}
