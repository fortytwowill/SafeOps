'use server'

// Server actions for the in-UI sidebar editor (/admin/navigation).
// All gated by `admin.nav.manage`. The whole nav layout is saved atomically as
// one tenant_nav_config row; revalidating the root layout re-renders the
// sidebar everywhere.

import { revalidatePath } from 'next/cache'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { assertCan } from '@beaconhs/tenant'
import { tenantNavConfigs, type TenantNavConfig } from '@beaconhs/db/schema'
import { requireRequestContext } from '@/lib/auth'
import { isUuid } from '@/lib/list-params'
import { recordAudit } from '@/lib/audit'
import { loadNavConfig } from '@/lib/nav/resolve'
import { stampKnownModules } from '@/lib/nav/registry'

// The sidebar renders these values for every user in the tenant, so only known
// fields of the right type are stored: a bad save must not break every page.
const presentation = {
  iconKey: z.string().max(48).optional(),
  hidden: z.boolean().optional(),
}
// Everyone in the tenant can click these, so a link must not run script.
const LINK_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:']
const isNavLink = (href: string) =>
  URL.canParse(href, 'https://app.invalid') &&
  LINK_PROTOCOLS.includes(new URL(href, 'https://app.invalid').protocol)
const NavConfigSchema: z.ZodType<TenantNavConfig> = z.object({
  version: z.literal(1),
  groups: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      items: z.array(
        z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('module'),
            moduleKey: z.string(),
            label: z.string().optional(),
            ...presentation,
          }),
          z.object({
            kind: z.literal('form'),
            templateId: z.string().refine(isUuid),
            label: z.string().optional(),
            ...presentation,
          }),
          z.object({
            kind: z.literal('link'),
            href: z.string().refine(isNavLink),
            label: z.string(),
            ...presentation,
          }),
        ]),
      ),
    }),
  ),
})

export async function saveNavConfig(
  config: TenantNavConfig,
): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requireRequestContext()
  assertCan(ctx, 'admin.nav.manage')

  const parsed = NavConfigSchema.safeParse(config)
  if (!parsed.success) return { ok: false, error: 'Invalid navigation layout.' }

  // Stamp the currently-shipped module keys so the resolver can tell a
  // deliberately deleted module (known, stays deleted) from one shipped after
  // this save (unknown, auto-appended). Server-side so the client can't skew it.
  const stamped = stampKnownModules(parsed.data)
  await ctx.db((tx) =>
    tx
      .insert(tenantNavConfigs)
      .values({ tenantId: ctx.tenantId, config: stamped })
      .onConflictDoUpdate({
        target: tenantNavConfigs.tenantId,
        set: { config: stamped, updatedAt: new Date() },
      }),
  )
  await recordAudit(ctx, {
    entityType: 'tenant_nav_config',
    entityId: ctx.tenantId,
    action: 'update',
    summary: 'Sidebar navigation updated',
    after: stamped as unknown as Record<string, unknown>,
  })
  // Re-render the root (app) layout everywhere so the new sidebar takes effect.
  revalidatePath('/', 'layout')
  return { ok: true }
}

// Returns the materialised default config so the editor can rebuild its client
// state — router.refresh() alone re-renders the server tree but does NOT
// remount the client editor, which would keep showing the pre-reset layout.
export async function resetNavConfig(): Promise<{ ok: boolean; config: TenantNavConfig }> {
  const ctx = await requireRequestContext()
  assertCan(ctx, 'admin.nav.manage')

  const config = await ctx.db(async (tx) => {
    await tx.delete(tenantNavConfigs).where(eq(tenantNavConfigs.tenantId, ctx.tenantId))
    return loadNavConfig(tx)
  })
  await recordAudit(ctx, {
    entityType: 'tenant_nav_config',
    entityId: ctx.tenantId,
    action: 'delete',
    summary: 'Sidebar navigation reset to defaults',
  })
  revalidatePath('/', 'layout')
  return { ok: true, config }
}

// One-click "Pin to sidebar" used by the forms gallery. Appends a form item to
// the current nav config (the saved row, or the materialised defaults) and
// persists it. Idempotent — pinning the same template twice is a no-op.
export async function pinFormToSidebar(
  templateId: string,
): Promise<{ ok: boolean; alreadyPinned?: boolean; error?: string }> {
  const ctx = await requireRequestContext()
  assertCan(ctx, 'admin.nav.manage')
  if (!isUuid(templateId)) return { ok: false, error: 'Missing template.' }

  let alreadyPinned = false
  await ctx.db(async (tx) => {
    const config = await loadNavConfig(tx)
    alreadyPinned = config.groups.some((g) =>
      g.items.some((i) => i.kind === 'form' && i.templateId === templateId),
    )
    if (!alreadyPinned) {
      // Prefer the dedicated "Forms" group; fall back to the first group.
      const target =
        config.groups.find((g) => g.id === 'forms') ??
        config.groups.find((g) => g.label.toLowerCase() === 'forms') ??
        config.groups[0]
      target?.items.push({ kind: 'form', templateId })
      const stamped = stampKnownModules(config)
      await tx
        .insert(tenantNavConfigs)
        .values({ tenantId: ctx.tenantId, config: stamped })
        .onConflictDoUpdate({
          target: tenantNavConfigs.tenantId,
          set: { config: stamped, updatedAt: new Date() },
        })
    }
  })

  if (!alreadyPinned) {
    await recordAudit(ctx, {
      entityType: 'tenant_nav_config',
      entityId: ctx.tenantId,
      action: 'update',
      summary: 'Pinned a form to the sidebar',
    })
    revalidatePath('/', 'layout')
  }
  return { ok: true, alreadyPinned }
}

// Remove every pinned-form item for this template from the nav config. Works
// even when the form was only auto-pinned (no saved row yet) — it materialises
// the current config minus the pin and persists it.
export async function unpinFormFromSidebar(
  templateId: string,
): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requireRequestContext()
  assertCan(ctx, 'admin.nav.manage')
  if (!isUuid(templateId)) return { ok: false, error: 'Missing template.' }

  await ctx.db(async (tx) => {
    const config = await loadNavConfig(tx)
    let changed = false
    for (const g of config.groups) {
      const next = g.items.filter((i) => !(i.kind === 'form' && i.templateId === templateId))
      if (next.length !== g.items.length) {
        g.items = next
        changed = true
      }
    }
    if (changed) {
      const stamped = stampKnownModules(config)
      await tx
        .insert(tenantNavConfigs)
        .values({ tenantId: ctx.tenantId, config: stamped })
        .onConflictDoUpdate({
          target: tenantNavConfigs.tenantId,
          set: { config: stamped, updatedAt: new Date() },
        })
    }
  })

  await recordAudit(ctx, {
    entityType: 'tenant_nav_config',
    entityId: ctx.tenantId,
    action: 'update',
    summary: 'Unpinned a form from the sidebar',
  })
  revalidatePath('/', 'layout')
  return { ok: true }
}
