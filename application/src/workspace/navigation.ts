import {
  BookOpen,
  Boxes,
  ChartNoAxesCombined,
  Database,
  House,
  Network,
  Sigma,
  TableProperties,
} from 'lucide-react'
import type { Tab } from '../metadata/MetadataWorkspace'

export const workspacePages = [
  {
    id: 'overview',
    label: 'Overview',
    section: 'Workspace',
    icon: House,
    title: 'Your planning workspace',
    description:
      'Turn business data into connected answers. Start with a file and build from there.',
  },
  {
    id: 'sources',
    label: 'Data library',
    section: 'Set up your data',
    icon: Database,
    title: 'Your data, in one place',
    description: 'Add files, inspect their contents, and choose which datasets to use.',
  },
  {
    id: 'dimensions',
    label: 'Dimensions',
    technical: 'Dimensions',
    section: 'Set up your data',
    icon: Boxes,
    title: 'Give your data business context',
    description:
      'Describe the things you plan with and the combinations that are valid in your business.',
  },
  {
    id: 'transactions',
    label: 'Transactions',
    technical: 'Transactions',
    section: 'Set up your data',
    icon: TableProperties,
    title: 'Connect your business records',
    description:
      'Tell us what each row represents, connect matching fields, and choose the values you need.',
  },
  {
    id: 'supporting',
    label: 'Supporting Tables',
    section: 'Set up your data',
    icon: Database,
    title: 'Supporting Tables',
    description: 'Source tables without a semantic role.',
  },
  {
    id: 'measures',
    label: 'Metrics & calculations',
    technical: 'Measures',
    section: 'Define your logic',
    icon: Sigma,
    title: 'Define what matters',
    description:
      'Choose values to track, create calculations, and decide how totals and edits should behave.',
  },
  {
    id: 'decision-view',
    label: 'Decision View',
    section: 'Explore & plan',
    icon: ChartNoAxesCombined,
    title: 'Explore, compare, and plan',
    description:
      'Arrange your business fields and metrics, build the network, and work with the results.',
  },
  {
    id: 'context-graph',
    label: 'Relationship map',
    technical: 'Context Graph',
    section: 'Explore & plan',
    icon: Network,
    title: 'See how your data connects',
    description: 'Follow the links between your business structure, records, and calculations.',
  },
] satisfies {
  id: Tab
  label: string
  technical?: string
  section: string
  icon: typeof BookOpen
  title: string
  description: string
}[]
export const pageFor = (tab: Tab) =>
  workspacePages.find((page) => page.id === tab) ?? workspacePages[0]
