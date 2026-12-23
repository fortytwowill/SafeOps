import { refreshAfterDeployment } from './deployment-guard'
import { flushRecordSaves } from './pending-record-saves'

// A page change after a release already reloads (`deploymentId` in next.config.ts). This covers
// a lazy part (sketch pad, chart, editor) asked for by an old tab, where "Try again" keeps failing.
const RELOADED_AT = 'safeops:chunk-reload'
const LOOP_GUARD_MS = 60_000

export function isStaleChunkError(error: unknown): boolean {
  return error instanceof Error && error.name === 'ChunkLoadError'
}

export async function reloadForStaleChunk(
  error: unknown,
  deps?: {
    storage: Pick<Storage, 'getItem' | 'setItem'>
    now: () => number
    flush: () => Promise<void>
    reload: () => void
  },
): Promise<boolean> {
  if (!isStaleChunkError(error)) return false
  const {
    now = Date.now,
    flush = flushRecordSaves,
    reload = () => window.location.reload(),
  } = deps ?? {}
  try {
    // Reading `sessionStorage` itself can throw. Without the guard, never reload.
    const storage = deps?.storage ?? sessionStorage
    const last = storage.getItem(RELOADED_AT)
    if (last !== null && now() - Number(last) < LOOP_GUARD_MS) return false
    storage.setItem(RELOADED_AT, String(now()))
  } catch {
    return false
  }
  // Queued record edits and uploads go first; if they cannot be delivered, stay on the page.
  return refreshAfterDeployment({ flush, confirmUnsent: async () => false, reload })
}
