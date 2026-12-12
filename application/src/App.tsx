import { useCallback, useRef, useState } from 'react'
import { ChevronDown, Layers3 } from 'lucide-react'
import { workspacePages, pageFor } from './workspace/navigation'
import { MetadataWorkspace, tabs, type Tab } from './metadata/MetadataWorkspace'
import { DataPreview } from './components/DataPreview'
import { TableCatalog } from './components/TableCatalog'
import { UploadPanel } from './components/UploadPanel'
import { useSources } from './hooks/useSources'

export default function App() {
  const [tab, setTab] = useState<Tab>(() => {
    const requested = new URLSearchParams(location.search).get('tab')
    const value =
      requested === 'materialise'
        ? 'decision-view'
        : requested === 'levels' || requested === 'dimensionMembers'
          ? 'dimensions'
          : requested
    return tabs.find((t) => t.id === value)?.id ?? 'overview'
  })
  const navigationGuard = useRef<((tab: Tab) => void) | null>(null)
  const [explorerHost, setExplorerHost] = useState<HTMLDivElement | null>(null)
  const [objectsOpen, setObjectsOpen] = useState(true)
  const applyTab = useCallback((value: Tab) => {
    setTab(value)
    const url = new URL(location.href)
    url.searchParams.set('tab', value)
    history.replaceState(null, '', url)
  }, [])
  const onTab = (value: Tab) => {
    if (value === tab) return
    if (navigationGuard.current) navigationGuard.current(value)
    else applyTab(value)
  }
  const sources = useSources()
  const connected = sources.status?.connected
  return (
    <div className="application-shell">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Layers3 size={22} strokeWidth={1.7} aria-hidden="true" />
          </div>
          <span>Semantic</span>
        </div>
        <nav aria-label="Workspace">
          {workspacePages
            .filter(
              (page) => !['dimensions', 'transactions', 'measures', 'supporting'].includes(page.id),
            )
            .map((item) => (
              <button
                key={item.id}
                className={'nav-item ' + (tab === item.id ? 'active' : '')}
                aria-label={item.label}
                title={item.label}
                onClick={() => onTab(item.id)}
                aria-current={tab === item.id ? 'page' : undefined}
              >
                <item.icon size={18} strokeWidth={1.7} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
        </nav>
        <section className="sidebar-catalog">
          <button
            className="sidebar-catalog-toggle"
            type="button"
            aria-expanded={objectsOpen}
            onClick={() => setObjectsOpen(!objectsOpen)}
          >
            Objects
            <ChevronDown size={14} />
          </button>
          <div ref={setExplorerHost} className="sidebar-explorer-slot" hidden={!objectsOpen} />
        </section>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <span>
            Workspace <span className="breadcrumb-divider">/</span>{' '}
            <strong>{pageFor(tab).label}</strong>
          </span>
          <div className="topbar-right">
            <div
              className={`connection-status ${connected ? 'connected' : sources.refreshing ? 'checking' : 'disconnected'}`}
              role="status"
            >
              <span className="connection-dot" aria-hidden="true" />
              {connected
                ? 'Data connection active'
                : sources.refreshing
                  ? 'Checking connection'
                  : 'Connection unavailable'}
            </div>
          </div>
        </header>
        <main id="main-content">
          <div className="page-heading">
            <div>
              <h1>{pageFor(tab).label}</h1>
            </div>
          </div>
          <MetadataWorkspace
            tab={tab}
            onTab={applyTab}
            navigationGuard={navigationGuard}
            explorerHost={explorerHost}
          >
            {(management) => (
              <>
                <div className="source-workspace">
                  <UploadPanel
                    maxRows={sources.status?.maxCsvRows ?? 5000}
                    maxBytes={sources.status?.maxFileBytes ?? 10_485_760}
                    onImported={async (result) => {
                      management.onImported?.()
                      await sources.imported(result)
                    }}
                  />
                  <TableCatalog
                    management={management}
                    tables={sources.tables}
                    selected={sources.selected}
                    loading={sources.refreshing}
                    error={sources.catalogError}
                    truncated={sources.truncated}
                    onSelect={sources.select}
                    onRefresh={() => void sources.refresh()}
                  />
                </div>
                {sources.selected && (
                  <DataPreview
                    table={sources.selected}
                    preview={sources.preview}
                    loading={sources.previewLoading}
                    error={sources.previewError}
                    offset={sources.offset}
                    limit={sources.limit}
                    onOffset={sources.setOffset}
                    onLimit={sources.changeLimit}
                    onRefresh={sources.refreshPreview}
                  />
                )}
              </>
            )}
          </MetadataWorkspace>
        </main>
        <footer className="app-footer">
          <span>Semantic · Planning workspace</span>
          <span>
            CSV uploads · {sources.status?.maxCsvRows.toLocaleString() ?? '5,000'} rows per file
          </span>
        </footer>
      </div>
    </div>
  )
}
