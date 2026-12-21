import { eq } from 'drizzle-orm'
import { enqueueEmail } from '@beaconhs/jobs'
import { consumeRateLimit } from '@beaconhs/jobs/rate-limit'
import { db, withSuperAdmin } from '@beaconhs/db'
import { tenants } from '@beaconhs/db/schema'
import { createSystemTranslator } from '@beaconhs/i18n/messages'
import { isValidEmailAddress } from '@beaconhs/emails'
import { can } from '@beaconhs/tenant'
import { getRequestContext } from '@/lib/auth'
import { appBaseUrl } from '@/lib/app-base-url'
import { appVersion } from '@/lib/app-version'
import { recordAudit } from '@/lib/audit'
import { buildBugReportEmail, bugReportDestination } from '@/lib/bug-report'
import {
  BUG_REPORT_MAX_DESCRIPTION_CHARS,
  BUG_REPORT_MAX_SCREENSHOT_BYTES,
  BUG_REPORT_SCREENSHOT_EXTENSIONS,
} from '@/lib/bug-report-limits'
import { actingUserEmailIdentity } from '@/lib/email-sender'
import { optimizeUploadedImage } from '@/lib/image-upload-optimization'
import { readBoundedRequestBody, RequestBodyTooLargeError } from '@/lib/request-body'
import { uploadedFileHeaderError } from '@/lib/upload-policy'

// The multipart envelope adds a little overhead to the screenshot itself. Stay
// under Next's 10 MB proxy buffer.
const MAX_REQUEST_BYTES = BUG_REPORT_MAX_SCREENSHOT_BYTES + 64 * 1024
const READ_TIMEOUT_MS = 30_000

const refuse = (status: number, error: string, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers })

export async function POST(request: Request): Promise<Response> {
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin') return refuse(403, 'forbidden')

  const ctx = await getRequestContext()
  if (!ctx) return refuse(401, 'unauthorized')
  if (!can(ctx, 'feedback.use')) return refuse(403, 'forbidden')

  const to = await bugReportDestination()
  if (!to) return refuse(503, 'unavailable')

  let rate
  try {
    rate = await consumeRateLimit({
      key: `bug-report:${ctx.tenantId}:${ctx.impersonation?.actor.userId ?? ctx.userId}`,
      limit: 5,
      windowSeconds: 600,
    })
  } catch (error) {
    console.error('[bug-report] rate limiter unavailable', {
      errorName: error instanceof Error ? error.name : 'unknown',
    })
    return refuse(503, 'unavailable')
  }
  if (!rate.allowed) {
    const retryAfter = Math.max(1, Math.ceil((rate.resetAt.getTime() - Date.now()) / 1000))
    return refuse(429, 'rate_limited', { 'Retry-After': String(retryAfter) })
  }

  const contentType = request.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) return refuse(415, 'invalid')

  let raw: Buffer
  try {
    raw = await readBoundedRequestBody(request, {
      maxBytes: MAX_REQUEST_BYTES,
      timeoutMs: READ_TIMEOUT_MS,
    })
  } catch (error) {
    return error instanceof RequestBodyTooLargeError
      ? refuse(413, 'too_large')
      : refuse(400, 'invalid')
  }
  let form: FormData
  try {
    form = await new Response(new Uint8Array(raw), {
      headers: { 'content-type': contentType },
    }).formData()
  } catch {
    return refuse(400, 'invalid')
  }

  const descriptionField = form.get('description')
  if (typeof descriptionField !== 'string') return refuse(400, 'invalid')
  const description = descriptionField.trim()
  if (!description || description.length > BUG_REPORT_MAX_DESCRIPTION_CHARS) {
    return refuse(400, 'invalid')
  }

  const field = (name: string) => {
    const value = form.get(name)
    return typeof value === 'string' ? value : ''
  }
  const pathnameField = field('pathname').slice(0, 500)
  const pathname = /^\/\S*$/.test(pathnameField) ? pathnameField : '/'
  const pageTitle = field('pageTitle').trim().slice(0, 200) || undefined
  const viewportField = field('viewport')
  const viewport = /^\d{2,5}x\d{2,5}$/.test(viewportField) ? viewportField : undefined

  let attachment: { filename: string; content: string; contentType: string } | undefined
  const screenshot = form.get('screenshot')
  if (screenshot instanceof File && screenshot.size > 0) {
    if (screenshot.size > BUG_REPORT_MAX_SCREENSHOT_BYTES) {
      return refuse(413, 'screenshot_too_large')
    }
    const type = screenshot.type.split(';', 1)[0]!.trim().toLowerCase()
    const extension = BUG_REPORT_SCREENSHOT_EXTENSIONS[type]
    if (!extension) return refuse(400, 'screenshot_type')
    const bytes = Buffer.from(await screenshot.arrayBuffer())
    if (uploadedFileHeaderError('image', type, bytes) !== null) {
      return refuse(400, 'screenshot_type')
    }
    let image
    try {
      image = await optimizeUploadedImage({
        body: bytes,
        contentType: type,
        filename: `screenshot.${extension}`,
      })
    } catch {
      return refuse(400, 'screenshot_type')
    }
    attachment = {
      filename: image.filename,
      content: image.body.toString('base64'),
      contentType: image.contentType,
    }
  }

  const identity = ctx.impersonation
    ? { senderName: ctx.impersonation.actor.name, replyTo: ctx.impersonation.actor.email }
    : await actingUserEmailIdentity(ctx)
  const senderName =
    identity.senderName
      ?.replace(/[<>\r\n]/g, ' ')
      .trim()
      .slice(0, 128) || undefined
  const replyTo =
    identity.replyTo && isValidEmailAddress(identity.replyTo) ? identity.replyTo : undefined

  const tenantName = await withSuperAdmin(db, async (tx) => {
    const [row] = await tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, ctx.tenantId))
      .limit(1)
    return row?.name ?? ''
  })

  const email = buildBugReportEmail({
    description,
    pathname,
    pageTitle,
    viewport,
    tenantName,
    tenantId: ctx.tenantId,
    reporterName: senderName ?? 'Unknown',
    reporterEmail: replyTo ?? '',
    impersonating: ctx.impersonation ? (ctx.membership?.displayName ?? ctx.userId) : undefined,
    locale: ctx.locale,
    baseUrl: appBaseUrl(),
    version: appVersion(),
    userAgent: (request.headers.get('user-agent') ?? 'unknown').slice(0, 400),
    hasScreenshot: attachment !== undefined,
  })

  try {
    await enqueueEmail(
      {
        to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        ...(senderName ? { senderName } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(attachment ? { attachments: [attachment] } : {}),
        meta: { category: 'bug_report', userId: ctx.userId },
      },
      { removeOnComplete: true, removeOnFail: { age: 24 * 3600 } },
    )
  } catch (error) {
    console.error('[bug-report] failed to enqueue', {
      errorName: error instanceof Error ? error.name : 'unknown',
    })
    return refuse(503, 'unavailable')
  }

  const t = createSystemTranslator(ctx.defaultLocale)
  try {
    await recordAudit(ctx, {
      entityType: 'bug_report',
      action: 'send',
      summary: t('Sent a bug report'),
      metadata: { pathname, screenshot: attachment !== undefined },
    })
  } catch (error) {
    console.error('[bug-report] failed to record audit', error)
  }

  return Response.json({ ok: true }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
}
