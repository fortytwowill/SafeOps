// The one place that names the product. SafeOps is a modified fork of BeaconHS (docs/adr/0006).
export const PRODUCT_NAME = 'SafeOps'
export const UPSTREAM_PRODUCT_NAME = 'BeaconHS'
export const SOURCE_URL = 'https://github.com/fortytwowill/beaconhs'
export const UPSTREAM_SOURCE_URL = 'https://github.com/braedonsaunders/beaconhs'
export const LICENSE_SPDX = 'AGPL-3.0-or-later'
export const MODIFIED_SINCE = '2026-12-19'

/** Render upstream copy under the SafeOps name without changing its catalogue key. */
export function brandCopy(text: string): string {
  return text.includes(UPSTREAM_PRODUCT_NAME)
    ? text.replaceAll(UPSTREAM_PRODUCT_NAME, PRODUCT_NAME)
    : text
}
