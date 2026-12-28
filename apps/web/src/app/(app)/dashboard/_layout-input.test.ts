import { expect, it } from 'vitest'
import { filterPersistableDashboardWidgets } from './_layout-input'

it('places each widget once', () => {
  const place = (id: string, y: number) => ({ id, x: 0, y, w: 1, h: 1 })
  const kept = filterPersistableDashboardWidgets([
    place('personal-inbox', 0),
    place('personal-inbox', 1),
    place('personal-actions', 2),
  ])
  expect(kept.map((w) => [w.id, w.y])).toEqual([
    ['personal-inbox', 0],
    ['personal-actions', 2],
  ])
})
