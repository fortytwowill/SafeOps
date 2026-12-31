/** Merges addresses into a comma list, one copy per address ignoring case (first casing wins). */
export function mergeRecipientAddresses(current: string, extra: string[]): string {
  const have = new Map<string, string>()
  for (const address of [
    ...current
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    ...extra,
  ]) {
    if (!have.has(address.toLowerCase())) have.set(address.toLowerCase(), address)
  }
  return Array.from(have.values()).join(', ')
}
