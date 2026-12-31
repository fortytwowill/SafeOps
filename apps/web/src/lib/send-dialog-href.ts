/** Close by dropping only the `send` flag; other params (e.g. tab) stay. */
export function closeDialogHref(pathname: string, search: string): string {
  const params = new URLSearchParams(search)
  params.delete('send')
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}
