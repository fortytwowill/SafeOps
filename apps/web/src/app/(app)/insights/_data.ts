// Data for the Insights dashboards: the user's dashboard tabs and the
// server-compiled Card renders (each under RLS). Every metric widget is a
// BHQL-backed system card; the only bespoke payload left is the AI flag.

import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import {
  insightDashboardPins,
  insightDashboards,
  type BhqlQuery,
  type DashboardParam,
  type DashboardParamMap,
  type InsightDashboardLayout,
} from '@beaconhs/db/schema'
import type { RequestContext } from '@beaconhs/tenant'
import type { BhqlResult } from '@beaconhs/analytics'
import { runBhql } from '@beaconhs/analytics/server'
import { resolveAnalyticsAccess, systemCardEntityMap } from '@/lib/analytics-access'
import { cachedCardResult, withCardSlot } from './_card-cache'
import { cardErrorMessage } from './_error'
import { applyParams } from './_params'
import { canSeePublishedInsight, getInsightRoleKeys } from './_visibility'
import { DEFAULT_INSIGHT_LAYOUT } from './_widgets'
import type { CardRow } from './cards/_data'

type Access = Awaited<ReturnType<typeof resolveAnalyticsAccess>>

function runCard(
  ctx: RequestContext,
  access: Access,
  query: BhqlQuery,
  trustedSystemCard: boolean,
): Promise<BhqlResult> {
  const trustScope = trustedSystemCard ? 'system' : 'user'
  // Keyed by tenant + access + the FINAL (param-injected) query, so a key never
  // crosses what RLS and the viewer's catalogue allow.
  const key = `${ctx.tenantId}:${access.scopeKey}:${trustScope}:${JSON.stringify(query)}`
  return cachedCardResult(key, () =>
    withCardSlot(`${ctx.tenantId}:${ctx.userId}`, () =>
      ctx.db((tx) =>
        runBhql(tx, query, {
          maxRows: 20_000,
          entityMap: trustedSystemCard ? systemCardEntityMap() : access.entityMap,
        }),
      ),
    ),
  )
}

/** A Card compiled for a dashboard cell (server-side, under RLS). */
export type CardRender = {
  id: string
  name: string
  kind: string
  vizType: string
  vizSettings: Record<string, unknown>
  result: BhqlResult | null
  error: string | null
  /** For an `ai` card: the stored instruction, rendered with an on-demand button. */
  aiPrompt?: string | null
}

/** Compile each referenced Card's query in parallel (each under its own RLS tx).
 *  When the dashboard defines parameters, `applyParams` folds the current values
 *  into each card's filter before it is compiled, so one control fans out across
 *  every mapped card. AI cards are NOT run here — they execute their model on
 *  demand from the cell, so a dashboard load never pays LLM cost. */
export async function loadDashboardCardRenders(
  ctx: RequestContext,
  cards: Array<
    Pick<
      CardRow,
      'id' | 'name' | 'kind' | 'query' | 'vizType' | 'vizSettings' | 'config' | 'trustedSystemCard'
    >
  >,
  opts: {
    paramValues?: Record<string, unknown>
    paramMap?: DashboardParamMap
    params?: DashboardParam[]
  } = {},
): Promise<CardRender[]> {
  const { paramValues = {}, paramMap = {}, params = [] } = opts
  let access: Promise<Access> | undefined
  return Promise.all(
    cards.map(async (c) => {
      const base = {
        id: c.id,
        name: c.name,
        kind: c.kind,
        vizType: c.vizType,
        vizSettings: c.vizSettings,
      }
      if (c.kind === 'ai') {
        return {
          ...base,
          result: null,
          error: null,
          aiPrompt: c.config?.kind === 'ai' ? c.config.prompt : null,
        }
      }
      try {
        const query = applyParams(c.query, paramValues, paramMap, c.id, params)
        access ??= ctx.db((tx) => resolveAnalyticsAccess(ctx, tx))
        // A system card may read organisation-wide figures because its query is fixed. With a
        // filter someone chose it is an ordinary query, limited to what the viewer may read.
        const trusted = c.trustedSystemCard === true && query === c.query
        const result = await runCard(ctx, await access, query, trusted)
        return { ...base, result, error: null }
      } catch (e) {
        return {
          ...base,
          result: null,
          error: cardErrorMessage(e),
        }
      }
    }),
  )
}

export type InsightDashboardRow = {
  id: string
  name: string
  layout: InsightDashboardLayout
  params: DashboardParam[]
  paramMap: DashboardParamMap
  /** True for the user's own dashboards; false for pinned (others') ones. */
  owned: boolean
  status: 'draft' | 'published'
  /** Publish restriction (role keys); null/empty = everyone. */
  allowedRoles: string[] | null
}

/** The user's /insights tabs = their OWN dashboards + the published dashboards
 *  they've pinned from the library. A default is created on first visit. */
export async function loadDashboards(
  ctx: RequestContext,
  systemCards: Map<string, { id: string }>,
): Promise<InsightDashboardRow[]> {
  // Remap built-in widget keys onto their real system-card ids so the Overview
  // renders (and persists on save) as actual Cards, not hard-coded widgets.
  const remap = (layout: InsightDashboardLayout): InsightDashboardLayout => ({
    widgets: layout.widgets.map((w) =>
      systemCards.has(w.id) ? { ...w, id: systemCards.get(w.id)!.id } : w,
    ),
  })
  const owned = await ctx.db((tx) =>
    tx
      .select({
        id: insightDashboards.id,
        name: insightDashboards.name,
        sortOrder: insightDashboards.sortOrder,
        layout: insightDashboards.layout,
        params: insightDashboards.params,
        paramMap: insightDashboards.paramMap,
        status: insightDashboards.status,
        allowedRoles: insightDashboards.allowedRoles,
        createdAt: insightDashboards.createdAt,
      })
      .from(insightDashboards)
      .where(and(eq(insightDashboards.userId, ctx.userId), isNull(insightDashboards.deletedAt)))
      .orderBy(asc(insightDashboards.sortOrder), asc(insightDashboards.createdAt)),
  )

  const pinned = await ctx.db((tx) =>
    tx
      .select({
        id: insightDashboards.id,
        name: insightDashboards.name,
        sortOrder: insightDashboardPins.sortOrder,
        layout: insightDashboards.layout,
        params: insightDashboards.params,
        paramMap: insightDashboards.paramMap,
        status: insightDashboards.status,
        allowedRoles: insightDashboards.allowedRoles,
      })
      .from(insightDashboardPins)
      .innerJoin(insightDashboards, eq(insightDashboards.id, insightDashboardPins.dashboardId))
      .where(
        and(
          eq(insightDashboardPins.userId, ctx.userId),
          eq(insightDashboards.status, 'published'),
          isNull(insightDashboards.deletedAt),
        ),
      )
      .orderBy(asc(insightDashboardPins.sortOrder)),
  )
  const roleKeys = await getInsightRoleKeys(ctx)

  if (owned.length === 0 && pinned.length === 0) {
    // Check + insert in ONE transaction guarded by a per-(tenant, user) advisory
    // lock — several first-loads can race (two tabs, prefetch + click) and a bare
    // select-then-insert would double-seed the default (mirrors ensureSystemCards).
    const created = await ctx.db(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.tenantId}:${ctx.userId}:insight-default`}))`,
      )
      const [existing] = await tx
        .select({
          id: insightDashboards.id,
          name: insightDashboards.name,
          layout: insightDashboards.layout,
        })
        .from(insightDashboards)
        .where(and(eq(insightDashboards.userId, ctx.userId), isNull(insightDashboards.deletedAt)))
        .orderBy(asc(insightDashboards.createdAt))
        .limit(1)
      if (existing) return existing
      const [row] = await tx
        .insert(insightDashboards)
        .values({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          name: 'Overview',
          sortOrder: 0,
          layout: DEFAULT_INSIGHT_LAYOUT,
        })
        .returning({
          id: insightDashboards.id,
          name: insightDashboards.name,
          layout: insightDashboards.layout,
        })
      return row
    })
    return created
      ? [
          {
            id: created.id,
            name: created.name,
            layout: remap(created.layout),
            params: [],
            paramMap: {},
            owned: true,
            status: 'draft' as const,
            allowedRoles: null,
          },
        ]
      : []
  }

  return [
    ...owned.map((r) => ({
      id: r.id,
      name: r.name,
      layout: remap(r.layout),
      params: r.params,
      paramMap: r.paramMap,
      owned: true,
      status: r.status,
      allowedRoles: r.allowedRoles,
    })),
    ...pinned
      .filter((r) => canSeePublishedInsight(ctx, r.allowedRoles, roleKeys))
      .map((r) => ({
        id: r.id,
        name: r.name,
        layout: remap(r.layout),
        params: r.params,
        paramMap: r.paramMap,
        owned: false,
        status: r.status,
        allowedRoles: r.allowedRoles,
      })),
  ]
}
