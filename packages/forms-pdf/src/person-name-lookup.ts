export function uniquePersonNameLookup(
  rows: readonly { id: string; firstName: string; lastName: string }[],
): Map<string, string> {
  const names = new Map<string, string | null>()
  for (const row of rows) {
    const key = `${row.lastName}, ${row.firstName}`.toLowerCase()
    names.set(key, names.has(key) ? null : row.id)
  }
  return new Map([...names].filter((entry): entry is [string, string] => entry[1] !== null))
}
