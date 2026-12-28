/** The `#rrggbb` value a colour input sends, or null. Stored colours are used in inline CSS. */
export function hexColor(value: unknown): string | null {
  const color = typeof value === 'string' ? value.trim() : ''
  return /^#[0-9a-f]{6}$/i.test(color) ? color : null
}
