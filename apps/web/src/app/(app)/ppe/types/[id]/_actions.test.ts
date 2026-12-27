import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'

const where = vi.fn<(condition: SQL) => Promise<void>>()

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  requireRequestContext: async () => ({
    tenantId: 'tenant-1',
    db: (run: (tx: unknown) => unknown) => run({ update: () => ({ set: () => ({ where }) }) }),
  }),
}))
vi.mock('@/lib/module-admin/guard', () => ({ assertCanManageModule: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn(), recordAuditInTransaction: vi.fn() }))
vi.mock('@/lib/ppe-type-deletion', () => ({ deletePpeTypeInTransaction: vi.fn() }))

import { updateType } from './_actions'

describe('updateType', () => {
  it('writes only the type of the active tenant', async () => {
    await updateType({
      id: 'type-1',
      name: 'Harness',
      category: null,
      isInspectable: false,
      everyDays: null,
      requiresCertificate: false,
      sizingScheme: null,
    })

    const query = new PgDialect().sqlToQuery(where.mock.calls[0]![0])
    expect(query.sql).toContain('"tenant_id" = $2')
    expect(query.params).toEqual(['type-1', 'tenant-1'])
  })
})
