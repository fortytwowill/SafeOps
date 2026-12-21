export const BUG_REPORT_MAX_DESCRIPTION_CHARS = 4_000
export const BUG_REPORT_MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024
/** Accepted screenshot types and the attachment file extension for each. */
export const BUG_REPORT_SCREENSHOT_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}
