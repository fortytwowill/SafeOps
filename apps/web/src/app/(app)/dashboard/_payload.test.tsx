import { Children, isValidElement, type ReactNode } from 'react'
import { expect, it, vi } from 'vitest'

const WORKER = { permissions: new Set<string>(), isSuperAdmin: false, timezone: 'UTC' }
const WIDGET_IDS = ['personal-inbox', 'personal-actions', 'list-expiring-training']
const LAYOUT = { widgets: WIDGET_IDS.map((id) => ({ id, x: 0, y: 0, w: 1, h: 1 })) }
const { SYSTEM_CARDS, loadDashboardCardRenders } = vi.hoisted(() => ({
  SYSTEM_CARDS: new Map<string, { id: string }>(),
  loadDashboardCardRenders: vi.fn(async () => []),
}))
const COLLEAGUE = { personName: 'Colleague Name' }

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ requireRequestContext: async () => WORKER }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/i18n/generated.server', () => ({
  getGeneratedTranslations: async () => (key: string) => key,
}))
vi.mock('./_metrics', () => ({
  loadDashboardMetrics: async () => ({ myInbox: [], expiringTraining30d: [COLLEAGUE] }),
}))
vi.mock('./_load-layout', () => ({
  loadDashboardLayout: async () => ({ layout: LAYOUT, role: 'worker' }),
}))
vi.mock('./_dashboard-grid', () => ({ DashboardGrid: () => null }))
vi.mock('./_dashboard-header', () => ({ DashboardHeader: () => null }))
vi.mock('./_widget-views', () => ({ WidgetCard: () => null }))
vi.mock('./_operational-widgets', () => ({
  OperationalWidget: () => null,
  isOperationalWidget: () => false,
}))
vi.mock('../insights/cards/_data', () => ({ loadCardsForPalette: async () => [] }))
vi.mock('../insights/_data', () => ({ loadDashboardCardRenders }))
vi.mock('../insights/_system-cards', () => ({ ensureSystemCards: async () => SYSTEM_CARDS }))
vi.mock('../insights/_viz/card-cell.client', () => ({ CardCell: () => null }))

import { DashboardGrid } from './_dashboard-grid'
import { loadDashboardEditCanvas } from './_edit-canvas'
import { WIDGET_CARD_KEY, WIDGETS } from './_widget-registry'
import DashboardPage from './page'

type Nodes = Record<string, ReactNode>
/** Every card is a client component, so its props are what the browser receives. */
const sent = (nodes: Nodes) =>
  Object.fromEntries(
    Object.entries(nodes).map(([id, node]) => [
      id,
      isValidElement<{ data: object }>(node) ? node.props.data : null,
    ]),
  )
function gridNodes(tree: ReactNode): Nodes | undefined {
  for (const node of Children.toArray(tree)) {
    if (!isValidElement<{ nodes: Nodes; children?: ReactNode }>(node)) continue
    if (node.type === DashboardGrid) return node.props.nodes
    const found = gridNodes(node.props.children)
    if (found) return found
  }
}
const personalOnly = { 'personal-inbox': { myInbox: [] }, 'personal-actions': {} }

it('sends a worker no organization metrics with their dashboard', async () => {
  const page = await DashboardPage({ searchParams: Promise.resolve({}) })
  expect(sent(gridNodes(page)!)).toEqual(personalOnly)
})

it('sends none when they customize it either', async () => {
  const { nodes } = await loadDashboardEditCanvas(WORKER as never, LAYOUT as never, {
    includeLibraryCards: false,
    allowedWidgetIds: new Set(['personal-inbox', 'personal-actions']),
  })
  expect(sent(nodes)).toEqual(personalOnly)
})

it('sends a role editor only the names of widgets they may not see themselves', async () => {
  for (const key of Object.values(WIDGET_CARD_KEY)) SYSTEM_CARDS.set(key, { id: key })
  const { nodes } = await loadDashboardEditCanvas(WORKER as never, LAYOUT as never, {
    includeLibraryCards: false,
    allowedWidgetIds: new Set(Object.keys(WIDGETS)),
  })
  expect(nodes['list-expiring-training']).toBeTruthy()
  expect(sent(nodes)['list-expiring-training']).toBeUndefined()
  expect(sent(nodes)).toMatchObject(personalOnly)
  expect(loadDashboardCardRenders).not.toHaveBeenCalled()
})
