import { createPortal } from 'react-dom'
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Sigma,
  TableProperties,
  Database,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react'
import type { ObjectDocument, Snapshot } from '../metadata/types'
import { dimensionCatalog, dimensionGrain } from '../metadata/dimensionCatalog'
import type { Tab } from '../metadata/MetadataWorkspace'
import { sourceCategory } from './tableCategories'

export function objectTab(object: ObjectDocument): Tab {
  return object.kind === 'source'
    ? 'supporting'
    : object.kind === 'measure'
      ? 'measures'
      : object.kind === 'transaction'
        ? 'transactions'
        : 'dimensions'
}

export function ModelExplorer({
  data,
  activeTab,
  selectedId,
  baseId,
  disabled,
  editable,
  onSelect,
  onCreate,
  children,
  portalTarget,
}: {
  data: Snapshot
  activeTab: Tab
  selectedId?: string
  baseId?: string | null
  disabled: boolean
  editable: boolean
  onSelect: (object: ObjectDocument) => void
  onCreate: (tab: Tab) => void
  portalTarget?: HTMLElement | null
  children: ReactNode
}) {
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [focused, setFocused] = useState('dimensions')
  const [mode, setMode] = useState<'entities' | 'metrics'>(
    activeTab === 'measures' ? 'metrics' : 'entities',
  )
  const metricWorkspace = activeTab === 'measures'
  useEffect(() => {
    setMode(metricWorkspace ? 'metrics' : 'entities')
    setQuery('')
  }, [metricWorkspace])
  const tree = useRef<HTMLDivElement>(null)
  const groups =
    mode === 'entities'
      ? [
          {
            id: 'dimensions' as const,
            target: 'dimensions' as const,
            label: 'Dimensions',
            icon: Boxes,
            items: dimensionCatalog(data),
          },
          {
            id: 'transactions' as const,
            target: 'transactions' as const,
            label: 'Transactions',
            icon: TableProperties,
            items: data.transactions,
          },
          {
            id: 'supporting',
            target: 'supporting' as const,
            label: 'Supporting Tables',
            icon: Database,
            items: data.sources.filter(
              (source) =>
                source.definition.inScope && sourceCategory(source, data) === 'supporting',
            ),
          },
        ]
      : [
          {
            id: 'sourced',
            target: 'measures' as const,
            label: 'Sourced',
            icon: Sigma,
            items: data.measures.filter((m) => m.definition.measureType === 'referenced'),
          },
          {
            id: 'calculated',
            target: 'measures' as const,
            label: 'Calculated',
            icon: Sigma,
            items: data.measures.filter((m) => m.definition.measureType === 'calculated'),
          },
        ]
  if (
    !portalTarget &&
    !['dimensions', 'levels', 'transactions', 'measures', 'supporting'].includes(activeTab)
  )
    return <>{children}</>
  function toggle(id: string) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const current = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]')
    if (!current) return
    const visible = [...tree.current!.querySelectorAll<HTMLElement>('[role="treeitem"]')]
    const index = visible.indexOf(current)
    let next: HTMLElement | undefined
    if (event.key === 'ArrowDown') next = visible[Math.min(index + 1, visible.length - 1)]
    else if (event.key === 'ArrowUp') next = visible[Math.max(index - 1, 0)]
    else if (event.key === 'Home') next = visible[0]
    else if (event.key === 'End') next = visible.at(-1)
    else if (event.key === 'ArrowRight') {
      if (current.getAttribute('aria-expanded') === 'false') toggle(current.dataset.node!)
      else if (current.getAttribute('aria-expanded') === 'true') next = visible[index + 1]
    } else if (event.key === 'ArrowLeft') {
      if (current.getAttribute('aria-expanded') === 'true') toggle(current.dataset.node!)
      else next = visible.find((item) => item.dataset.node === current.dataset.parent)
    } else return
    event.preventDefault()
    next?.focus()
  }
  const explorer = (
    <section className="model-explorer" aria-label="Object explorer">
      <div className="explorer-mode" aria-label="Explorer category" role="group">
        <button
          type="button"
          aria-pressed={mode === 'entities'}
          onClick={() => {
            setMode('entities')
            setQuery('')
          }}
        >
          Entities
        </button>
        <button
          type="button"
          aria-pressed={mode === 'metrics'}
          onClick={() => {
            setMode('metrics')
            setQuery('')
          }}
        >
          Metrics
        </button>
      </div>
      <label className="explorer-search">
        <Search size={15} />
        <input
          aria-label="Find an object"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={mode === 'metrics' ? 'Search metrics…' : 'Search entities…'}
        />
      </label>
      <div
        ref={tree}
        role="tree"
        tabIndex={0}
        aria-label="Business objects"
        onKeyDown={navigate}
        onFocus={(event) => {
          if (event.target !== event.currentTarget) return
          const nodes = [...tree.current!.querySelectorAll<HTMLElement>('[role="treeitem"]')]
          ;(nodes.find((node) => node.dataset.node === focused) ?? nodes[0])?.focus()
        }}
      >
        {groups.map((group) => {
          const items = group.items
            .filter((item) =>
              (item.name + ' ' + item.description)
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
            )
            .sort((a, b) => a.name.localeCompare(b.name))
          const expanded = !!query || !collapsed.has(group.id)
          return (
            <div className="explorer-group" key={group.id}>
              <div className="explorer-group-heading">
                <button
                  role="treeitem"
                  aria-expanded={expanded}
                  aria-level={1}
                  data-node={group.id}
                  tabIndex={-1}
                  onFocus={() => setFocused(group.id)}
                  onClick={() => toggle(group.id)}
                >
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <group.icon size={16} />
                  <span>{group.label}</span>
                  <small>{items.length}</small>
                </button>
                {editable && (
                  <button
                    type="button"
                    className="explorer-add"
                    aria-label={'Add to ' + group.label}
                    disabled={disabled}
                    onClick={() => onCreate(group.target)}
                  >
                    <Plus size={14} />
                  </button>
                )}
              </div>
              {expanded && (
                <div role="group" aria-label={group.label}>
                  {items.map((item) => {
                    const transactionId =
                      item.kind === 'measure' && item.definition.measureType === 'referenced'
                        ? item.definition.transactionId
                        : undefined
                    const selected =
                      selectedId === item.objectId ||
                      (item.kind === 'dimensionMembers' &&
                        selectedId === dimensionGrain(data, item.objectId)?.objectId)
                    const base =
                      group.id === 'dimensions' &&
                      baseId === dimensionGrain(data, item.objectId)?.objectId
                    return (
                      <button
                        type="button"
                        role="treeitem"
                        aria-level={2}
                        aria-selected={selected}
                        data-node={item.objectId}
                        data-parent={group.id}
                        tabIndex={-1}
                        onFocus={() => setFocused(item.objectId)}
                        className={'explorer-object' + (selected ? ' selected' : '')}
                        key={item.objectId}
                        disabled={disabled}
                        onClick={() => onSelect(item)}
                        title={item.name}
                      >
                        <span className={'explorer-object-icon ' + group.target}>
                          <group.icon size={13} />
                        </span>
                        <span>
                          {item.name}
                          {item.kind === 'measure' && (
                            <small>
                              {item.definition.measureType === 'referenced'
                                ? data.transactions.find((t) => t.objectId === transactionId)?.name
                                : 'Calculated metric'}
                            </small>
                          )}
                        </span>
                        {base && <small>Base</small>}
                      </button>
                    )
                  })}
                  {!items.length && (
                    <p className="explorer-empty">{query ? 'No matches' : 'Nothing here yet'}</p>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="explorer-footer">
        <span className="explorer-status-dot" />
        {activeTab === 'measures'
          ? 'Define values and business rules'
          : activeTab === 'transactions'
            ? 'Connect records at the right detail'
            : 'Organise your business context'}
      </div>
    </section>
  )
  return portalTarget ? (
    <>
      {createPortal(explorer, portalTarget)}
      <div className="model-detail">{children}</div>
    </>
  ) : (
    <div className="model-workbench">
      {explorer}
      <div className="model-detail">{children}</div>
    </div>
  )
}
