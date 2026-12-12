import { Check, ChevronDown, Search, TableProperties } from 'lucide-react'
import { useId, useRef, useState } from 'react'

export type Choice = { value: string; label: string; detail?: string }
/** Searchable, descriptive choices backed by the same stable IDs as the standard Select. */
export function ChoicePicker({
  label,
  value,
  items,
  onChange,
  required = true,
  optionsLayout = 'list',
}: {
  label: string
  value: string
  items: Choice[]
  onChange: (value: string) => void
  required?: boolean
  optionsLayout?: 'list' | 'grid'
}) {
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [invalid, setInvalid] = useState(false)
  const id = useId()
  const search = useRef<HTMLInputElement>(null)
  const changeButton = useRef<HTMLButtonElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const selected = items.find((item) => item.value === value)
  const open = expanded || !selected
  const matches = items.filter((item) =>
    (item.label + ' ' + (item.detail ?? '')).toLowerCase().includes(query.trim().toLowerCase()),
  )
  function choose(item: Choice) {
    onChange(item.value)
    setExpanded(false)
    setQuery('')
    setInvalid(false)
    requestAnimationFrame(() => changeButton.current?.focus())
  }
  return (
    <fieldset className="choice-picker">
      <legend>{label}</legend>
      <select
        className="choice-validation"
        aria-label={label}
        tabIndex={-1}
        value={value}
        required={required}
        aria-invalid={invalid}
        aria-describedby={invalid ? id + '-error' : undefined}
        onChange={(e) => onChange(e.target.value)}
        onInvalid={(e) => {
          e.preventDefault()
          setExpanded(true)
          setInvalid(true)
          requestAnimationFrame(() => search.current?.focus())
        }}
      >
        <option value="">Choose an option</option>
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
      {selected && (
        <div className="choice-selected">
          <span className="choice-selected-icon">
            <TableProperties size={19} />
          </span>
          <div>
            <strong>{selected.label}</strong>
            {selected.detail && <small>{selected.detail}</small>}
          </div>
          <button
            ref={changeButton}
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setExpanded(!expanded)}
          >
            Change
            <ChevronDown size={13} />
          </button>
        </div>
      )}
      {open && (
        <div className="choice-options" id={id}>
          <label className="choice-search">
            <Search size={14} />
            <input
              ref={search}
              aria-label={'Search ' + label}
              placeholder="Search available options…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (matches[0]) choose(matches[0])
                }
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  options.current?.querySelector('button')?.focus()
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setExpanded(false)
                  setQuery('')
                  changeButton.current?.focus()
                }
              }}
            />
          </label>
          <div
            ref={options}
            className={'choice-options-list' + (optionsLayout === 'grid' ? ' is-grid' : '')}
            role="group"
            aria-label={'Options for ' + label}
          >
            {matches.map((item) => (
              <button
                type="button"
                key={item.value}
                className={item.value === value ? 'is-chosen' : ''}
                aria-pressed={item.value === value}
                onClick={() => choose(item)}
              >
                <TableProperties size={16} />
                <span>
                  <strong>{item.label}</strong>
                  {item.detail && <small>{item.detail}</small>}
                </span>
                {item.value === value && <Check size={15} />}
              </button>
            ))}
            {!matches.length && (
              <p>
                {items.length
                  ? 'No matching options. Try another search.'
                  : 'No saved data is available here yet.'}
              </p>
            )}
          </div>
        </div>
      )}
      {invalid && (
        <p className="choice-error" id={id + '-error'} role="status">
          Choose an option to continue.
        </p>
      )}
    </fieldset>
  )
}
