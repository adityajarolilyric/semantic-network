import { ArrowRight, Boxes, Database, Plus, Sigma, TableProperties } from 'lucide-react'
import { WorkspaceReset } from '../components/WorkspaceReset'
import { dimensionCatalog } from '../metadata/dimensionCatalog'
import type { ObjectDocument, Snapshot } from '../metadata/types'
import type { Tab } from '../metadata/MetadataWorkspace'
import { sourceCategory } from './tableCategories'

export function WorkspaceOverview({
  data,
  loading,
  onNavigate,
  onOpen,
}: {
  data: Snapshot
  loading: boolean
  onNavigate: (tab: Tab) => void
  onOpen?: (object: ObjectDocument) => void
}) {
  const dimensions = dimensionCatalog(data)
  const supporting = data.sources.filter(
    (source) => source.definition.inScope && sourceCategory(source, data) === 'supporting',
  )
  const stats = [
    { tab: 'sources' as const, label: 'Datasets', count: data.sources.length, icon: Database },
    { tab: 'dimensions' as const, label: 'Dimensions', count: dimensions.length, icon: Boxes },
    {
      tab: 'transactions' as const,
      label: 'Transactions',
      count: data.transactions.length,
      icon: TableProperties,
    },
    { tab: 'measures' as const, label: 'Metrics', count: data.measures.length, icon: Sigma },
    {
      tab: 'supporting' as const,
      label: 'Supporting Tables',
      count: supporting.length,
      icon: Database,
    },
  ]
  const recent = [...dimensions, ...data.transactions, ...data.measures, ...supporting]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 10)
  return (
    <div className="workspace-overview overview-dashboard">
      <div className="overview-actions">
        <WorkspaceReset compact />
        <button type="button" className="secondary-button" onClick={() => onNavigate('sources')}>
          <Plus size={14} />
          Add data
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => onNavigate('decision-view')}
        >
          Open Decision View
          <ArrowRight size={14} />
        </button>
      </div>
      <section aria-label="Your workspace at a glance" className="overview-stats">
        {stats.map((stat) => (
          <button key={stat.tab} onClick={() => onNavigate(stat.tab)}>
            <span className="overview-stat-icon">
              <stat.icon size={19} />
            </span>
            <div>
              <strong>{loading ? '—' : stat.count}</strong>
              <span>{stat.label}</span>
            </div>
            <ArrowRight size={14} />
          </button>
        ))}
      </section>
      <section className="overview-recent">
        <div className="overview-section-heading">
          <h2>Recently updated</h2>
          <span>Saved definitions</span>
        </div>
        {recent.length ? (
          <div className="overview-recent-list">
            {recent.map((object) => {
              const metric = object.kind === 'measure'
              const record = object.kind === 'transaction'
              const supportingTable = object.kind === 'source'
              const Icon = metric
                ? Sigma
                : record
                  ? TableProperties
                  : supportingTable
                    ? Database
                    : Boxes
              const tab = metric
                ? 'measures'
                : record
                  ? 'transactions'
                  : supportingTable
                    ? 'supporting'
                    : 'dimensions'
              return (
                <button
                  type="button"
                  key={object.objectId}
                  onClick={() => (onOpen ? onOpen(object) : onNavigate(tab))}
                >
                  <span
                    className={
                      'overview-recent-icon ' + (metric ? 'metric' : record ? 'records' : 'entity')
                    }
                  >
                    <Icon size={16} />
                  </span>
                  <strong>{object.name}</strong>
                  <span>
                    {metric
                      ? 'Metric'
                      : record
                        ? 'Transaction'
                        : supportingTable
                          ? 'Supporting table'
                          : 'Dimension'}
                  </span>
                  <ArrowRight size={14} />
                </button>
              )
            })}
          </div>
        ) : (
          <p className="overview-empty">
            {loading ? 'Loading definitions…' : 'No definitions yet.'}
          </p>
        )}
      </section>
    </div>
  )
}
