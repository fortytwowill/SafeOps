import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import type { Database } from '@beaconhs/db'
import {
  aiConversationShares,
  apiKeys,
  people,
  roleAssignments,
  tenantUsers,
  userPermissionOverrides,
} from '@beaconhs/db/schema'

/**
 * Caller holds the membership row lock; preserve the identity referenced by safety history.
 * Also revokes the API keys the member created, because they have seen those secrets. Returns
 * the names of those keys, or null when there was no membership to remove.
 */
export async function removeTenantMembership(tx: Database, tenantId: string, membershipId: string) {
  const [removed] = await tx
    .update(tenantUsers)
    .set({ status: 'suspended', removedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(tenantUsers.tenantId, tenantId),
        eq(tenantUsers.id, membershipId),
        isNull(tenantUsers.removedAt),
      ),
    )
    .returning({ id: tenantUsers.id, userId: tenantUsers.userId })
  if (!removed) return null
  await releasePersonLink(tx, tenantId, removed.userId)
  await clearMembershipGrants(tx, tenantId, membershipId, removed.userId)
  const revoked = await tx
    .update(apiKeys)
    .set({ revokedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(apiKeys.tenantId, tenantId),
        eq(apiKeys.createdBy, removed.userId),
        isNull(apiKeys.revokedAt),
      ),
    )
    .returning({ name: apiKeys.name })
  return { revokedApiKeys: revoked.map((key) => key.name) }
}

async function releasePersonLink(tx: Database, tenantId: string, userId: string) {
  await tx
    .update(people)
    .set({ userId: null, updatedAt: new Date() })
    .where(and(eq(people.tenantId, tenantId), eq(people.userId, userId)))
    .returning({ id: people.id })
}

async function clearMembershipGrants(
  tx: Database,
  tenantId: string,
  membershipId: string,
  userId: string,
) {
  await tx
    .delete(roleAssignments)
    .where(
      and(eq(roleAssignments.tenantId, tenantId), eq(roleAssignments.tenantUserId, membershipId)),
    )
  await tx
    .delete(userPermissionOverrides)
    .where(
      and(
        eq(userPermissionOverrides.tenantId, tenantId),
        eq(userPermissionOverrides.tenantUserId, membershipId),
      ),
    )
  await tx
    .delete(aiConversationShares)
    .where(
      and(
        eq(aiConversationShares.tenantId, tenantId),
        eq(aiConversationShares.targetUserId, userId),
      ),
    )
}

/** A fresh invitation/access grant reuses historical identity, never its old permissions. */
export async function restoreRemovedMembership(
  tx: Database,
  input: {
    tenantId: string
    userId: string
    displayName: string | null
    invitedBy: string
    invitedAt: Date
    status: 'active' | 'invited'
  },
) {
  const [existing] = await tx
    .select()
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, input.tenantId), eq(tenantUsers.userId, input.userId)))
    .limit(1)
    .for('update')
  if (!existing?.removedAt) return null
  await releasePersonLink(tx, input.tenantId, input.userId)
  await clearMembershipGrants(tx, input.tenantId, existing.id, input.userId)
  const invitedAt = new Date(
    Math.max(input.invitedAt.getTime(), (existing.invitedAt?.getTime() ?? 0) + 1),
  )
  const [restored] = await tx
    .update(tenantUsers)
    .set({
      ...input,
      invitedAt,
      removedAt: null,
      joinedAt: input.status === 'active' ? invitedAt : null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tenantUsers.tenantId, input.tenantId),
        eq(tenantUsers.id, existing.id),
        isNotNull(tenantUsers.removedAt),
      ),
    )
    .returning()
  return restored ?? null
}
