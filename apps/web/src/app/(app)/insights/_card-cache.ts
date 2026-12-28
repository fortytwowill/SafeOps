import type { BhqlResult } from '@beaconhs/analytics'

// Short-TTL, per-process cache of compiled card results. Dashboards re-render
// often (param tweaks, tab switches, the homepage on every nav) and the same
// card recurs across boards. Viewers choose the parameter values in the key, so
// both the number of entries and the cells they hold have hard limits.
const TTL_MS = 60_000
const MAX_ENTRIES = 500
const MAX_TOTAL_CELLS = 2_000_000
/** One result may take a tenth of the cache; a larger one is not kept. */
const MAX_RESULT_CELLS = MAX_TOTAL_CELLS / 10

type Entry = { at: number; cells: number; result: Promise<BhqlResult> }
const cache = new Map<string, Entry>()
let totalCells = 0

function drop(key: string): void {
  const entry = cache.get(key)
  if (!entry) return
  cache.delete(key)
  totalCells -= entry.cells
}

function cellCount(result: BhqlResult): number {
  return result.shape === 'pivot'
    ? result.rowKeys.length * result.columnKeys.length * result.valueMeasures.length
    : result.rows.length * result.columns.length
}

/** `key` must name the tenant, the viewer's access scope and the final query. */
export async function cachedCardResult(
  key: string,
  run: () => Promise<BhqlResult>,
): Promise<BhqlResult> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.result
  drop(key)

  // Stored before it settles, so identical cards loading together run once.
  const entry: Entry = { at: Date.now(), cells: 0, result: run() }
  cache.set(key, entry)
  if (cache.size > MAX_ENTRIES) drop(cache.keys().next().value!)
  try {
    const result = await entry.result
    // It may have been evicted while it ran.
    if (cache.get(key) === entry) {
      const cells = cellCount(result)
      if (cells > MAX_RESULT_CELLS) drop(key)
      else {
        entry.cells = cells
        totalCells += cells
        while (totalCells > MAX_TOTAL_CELLS) drop(cache.keys().next().value!)
      }
    }
    return result
  } catch (error) {
    if (cache.get(key) === entry) drop(key)
    throw error
  }
}

/** Every card query takes a connection from the pool all tenants share. */
const QUERIES_PER_VIEWER = 4
const viewers = new Map<string, { running: number; waiting: (() => void)[] }>()

/** Run `query` when the viewer has a free slot, in the order asked. */
export async function withCardSlot<T>(viewer: string, query: () => Promise<T>): Promise<T> {
  const slots = viewers.get(viewer) ?? { running: 0, waiting: [] }
  viewers.set(viewer, slots)
  if (slots.running < QUERIES_PER_VIEWER) slots.running += 1
  else await new Promise<void>((resolve) => slots.waiting.push(resolve))
  try {
    return await query()
  } finally {
    // The slot passes straight to the next in line, so `running` stays as is.
    const next = slots.waiting.shift()
    if (next) next()
    else {
      slots.running -= 1
      if (slots.running === 0) viewers.delete(viewer)
    }
  }
}
