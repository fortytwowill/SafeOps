import { NextResponse } from 'next/server'
import {
  renderPdfOnDemand,
  type OnDemandPdfJobData,
  type RenderedPdfArtifact,
} from '@beaconhs/jobs'
import { consumeRateLimit, freeSlot, takeSlot } from '@beaconhs/jobs/rate-limit'
import { deleteObject, getObject } from '@beaconhs/storage'
import type { RequestContext } from '@beaconhs/tenant'

function safePdfFilename(filename: string | null | undefined): string {
  const safe = (filename || 'download.pdf').replace(/["\r\n]/g, '_')
  return safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`
}

/** The worker's own message can name hosts, files or record data, so it stays in the log. */
function renderFailure(error: unknown): Response {
  const message = error instanceof Error ? error.message : String(error)
  if (/not found/i.test(message)) {
    return NextResponse.json({ error: 'The record for this PDF was not found' }, { status: 404 })
  }
  if (/timeout|timed out/i.test(message)) {
    return NextResponse.json({ error: 'The PDF took too long to render' }, { status: 504 })
  }
  return NextResponse.json({ error: 'PDF render failed' }, { status: 500 })
}

export function pdfBufferResponse(pdf: Buffer, filename: string): Response {
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Disposition': `inline; filename="${safePdfFilename(filename)}"`,
      'Content-Length': String(pdf.length),
      'Content-Type': 'application/pdf',
    },
  })
}

export async function storedPdfArtifactResponse(
  artifact: Pick<RenderedPdfArtifact, 'r2Key' | 'filename'>,
): Promise<Response> {
  const pdf = await getObject({ key: artifact.r2Key })
  return pdfBufferResponse(pdf, artifact.filename)
}

// Every tenant's PDFs share the worker's three render slots, so one person may
// hold two of them and has a budget per minute.
const RENDERS_PER_MINUTE = 20
const RENDERS_AT_ONCE = 2
const RENDER_TIMEOUT_MS = 90_000

function tooManyRenders(retryAfterSeconds: number): Response {
  return NextResponse.json(
    { error: 'Too many PDFs at once. Wait for the others to finish, then try again.' },
    { status: 429, headers: { 'Retry-After': String(Math.max(1, retryAfterSeconds)) } },
  )
}

type PdfViewer = Pick<RequestContext, 'tenantId' | 'userId' | 'impersonation'>

/** Render a PDF for the signed-in viewer, within that person's share of the queue. */
export async function renderOnDemandPdfResponse(
  viewer: PdfViewer,
  data: OnDemandPdfJobData,
): Promise<Response> {
  return withRenderShare(viewer, () => renderAndReadPdf(data))
}

/** Run a PDF render within the person's share, also for routes that render here. */
export async function withRenderShare(
  viewer: PdfViewer,
  render: () => Promise<Response>,
): Promise<Response> {
  const key = `pdf-view:${viewer.tenantId}:${viewer.impersonation?.actor.userId ?? viewer.userId}`
  let slot: string | null
  try {
    const rate = await consumeRateLimit({ key, limit: RENDERS_PER_MINUTE, windowSeconds: 60 })
    if (!rate.allowed) {
      return tooManyRenders(Math.ceil((rate.resetAt.getTime() - Date.now()) / 1000))
    }
    slot = await takeSlot(key, { slots: RENDERS_AT_ONCE, seconds: RENDER_TIMEOUT_MS / 1000 + 30 })
  } catch (error) {
    console.error('[pdf] render limiter unavailable', error)
    return NextResponse.json({ error: 'PDF rendering is unavailable' }, { status: 503 })
  }
  if (!slot) return tooManyRenders(5)
  try {
    return await render()
  } finally {
    // An unreleased slot frees itself when its time is up.
    await freeSlot(key, slot).catch(() => undefined)
  }
}

async function renderAndReadPdf(data: OnDemandPdfJobData): Promise<Response> {
  let artifact: RenderedPdfArtifact
  try {
    artifact = await renderPdfOnDemand(data, { timeoutMs: RENDER_TIMEOUT_MS })
  } catch (error) {
    console.error('[pdf] on-demand render failed', error)
    return renderFailure(error)
  }

  try {
    const pdf = await getObject({ key: artifact.r2Key })
    try {
      await deleteObject({ key: artifact.r2Key })
    } catch (deleteError) {
      console.warn(
        `[pdf] transient rendered artifact could not be deleted: ${artifact.r2Key}`,
        deleteError,
      )
    }
    return pdfBufferResponse(pdf, artifact.filename)
  } catch (error) {
    console.error(`[pdf] rendered artifact could not be read: ${artifact.r2Key}`, error)
    return NextResponse.json(
      { error: 'Rendered PDF could not be read from storage' },
      { status: 502 },
    )
  }
}
