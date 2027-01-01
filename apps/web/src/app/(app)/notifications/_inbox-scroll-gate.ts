/**
 * An infinite-scroll page may load only when the rows on screen already belong to
 * the filter being requested and no newer filter load has started. Otherwise its
 * cursor came from another filter's list.
 */
export function canLoadScrollPage(
  listFilterKey: string,
  requestedFilterKey: string,
  filterKey: string,
): boolean {
  return listFilterKey === filterKey && requestedFilterKey === filterKey
}
