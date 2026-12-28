import type { useGeneratedTranslations } from '@/i18n/generated'
import { confirmDialog } from '@/lib/confirm'
import { getDraftSyncEngine } from './engine'

/**
 * Remove these people's copies from this device before they sign out. Changes that
 * never reached the server are lost, so ask first; false means they cancelled.
 */
export async function discardDeviceDrafts(
  userIds: string[],
  tGenerated: ReturnType<typeof useGeneratedTranslations>,
): Promise<boolean> {
  const engine = getDraftSyncEngine()
  let pending = 0
  for (const userId of userIds) pending += await engine.pendingCountForUser(userId)
  if (pending > 0) {
    const confirmed = await confirmDialog({
      title: tGenerated('m_11a2fd169e0cf3'),
      message: tGenerated('m_1e550c8aff934b', { value0: pending }),
      confirmLabel: tGenerated('m_0f08243456ca7a'),
      tone: 'danger',
    })
    if (!confirmed) return false
  }
  for (const userId of userIds) await engine.purgeUser(userId)
  return true
}
