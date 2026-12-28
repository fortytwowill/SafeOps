import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { MAX_SECURE_FETCH_RESPONSE_BYTES } from '@beaconhs/sync/egress'
import {
  chromiumExecutableCandidates,
  injectPdfBase,
  limitEmbeddedImages,
  optimizePdfImageResource,
  PDF_RESOURCE_LIMITS,
  pdfResourceDecision,
} from './util'

describe('PDF document base injection', () => {
  it('inserts after a real head tag and falls back to a safe prefix', () => {
    expect(
      injectPdfBase('<html><head data-x="1"><title>X</title></head></html>', 'https://app.test'),
    ).toBe('<html><head data-x="1"><base href="https://app.test/"><title>X</title></head></html>')
    expect(injectPdfBase('<html><header>Not head</header></html>', 'https://app.test')).toBe(
      '<base href="https://app.test/"><html><header>Not head</header></html>',
    )
    expect(
      injectPdfBase(`<${'headless'.repeat(20_000)}>`, 'https://app.test').startsWith(
        '<base href="https://app.test/">',
      ),
    ).toBe(true)
  })
})

describe('PDF resource policy', () => {
  const storageOrigin = 'http://minio.internal:9000'
  const appOrigin = 'http://web.internal:3000'

  it.each(['data:image/png;base64,AA==', 'blob:null/8f9f', 'about:blank'])(
    'allows page-local image resources: %s',
    (url) => {
      expect(pdfResourceDecision(url, 'image', 'GET', storageOrigin, appOrigin)).toBe('local')
    },
  )

  it('allows only signed GET requests to the configured private storage origin', () => {
    expect(
      pdfResourceDecision(
        `${storageOrigin}/bucket/photo.png?X-Amz-Signature=abc`,
        'image',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('storage')
    expect(
      pdfResourceDecision(
        `${storageOrigin}/bucket/photo.png`,
        'image',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('block')
    expect(
      pdfResourceDecision(
        `${storageOrigin}/bucket/photo.png?X-Amz-Signature=`,
        'image',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('block')
  })

  it('allows resources only from the exact configured app origin', () => {
    expect(
      pdfResourceDecision(`${appOrigin}/brand/logo.png`, 'image', 'GET', storageOrigin, appOrigin),
    ).toBe('app')
    expect(
      pdfResourceDecision(
        'http://web.internal.evil.example/brand/logo.png',
        'image',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('block')
  })

  it('proxies HTTPS image/font/style resources through pinned public egress', () => {
    expect(
      pdfResourceDecision(
        'https://cdn.example.org/photo.png',
        'image',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('proxy')
    expect(
      pdfResourceDecision(
        'https://cdn.example.org/font.woff2',
        'font',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('proxy')
    expect(
      pdfResourceDecision(
        'https://cdn.example.org/layout.css',
        'stylesheet',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('proxy')
  })

  it.each([
    ['http://169.254.169.254/latest/meta-data', 'image', 'GET'],
    ['https://cdn.example.org/code.js', 'script', 'GET'],
    ['data:text/javascript,alert(1)', 'script', 'GET'],
    ['https://cdn.example.org/photo.png', 'image', 'POST'],
  ])('blocks unsupported request %s (%s %s)', (url, type, method) => {
    expect(pdfResourceDecision(url, type, method, storageOrigin, appOrigin)).toBe('block')
  })

  it('blocks credential-bearing URLs even when the origin otherwise matches', () => {
    expect(
      pdfResourceDecision(
        'http://user:password@web.internal:3000/logo.png',
        'image',
        'GET',
        storageOrigin,
        appOrigin,
      ),
    ).toBe('block')
  })

  it('accepts the same maximum image size as the upload contract', () => {
    expect(PDF_RESOURCE_LIMITS.singleBytes).toBe(50 * 1024 * 1024)
    expect(PDF_RESOURCE_LIMITS.totalBytes).toBeGreaterThan(PDF_RESOURCE_LIMITS.singleBytes)
  })

  it('downsamples large raster images without changing the stored original', async () => {
    const original = await sharp({
      create: {
        width: 4_096,
        height: 3_072,
        channels: 3,
        background: { r: 40, g: 120, b: 200 },
      },
    })
      .jpeg({ quality: 95 })
      .toBuffer()

    const optimized = await optimizePdfImageResource(original, 'image/jpeg')
    const metadata = await sharp(optimized.body).metadata()

    expect(optimized.contentType).toBe('image/jpeg')
    expect(metadata.width).toBeLessThanOrEqual(PDF_RESOURCE_LIMITS.imageDimension)
    expect(metadata.height).toBeLessThanOrEqual(PDF_RESOURCE_LIMITS.imageDimension)
    expect(optimized.body.length).toBeLessThanOrEqual(PDF_RESOURCE_LIMITS.renderedImageBytes)
  })
})

it.each(['image/jpg', 'image/x-anything'])(
  'limits the pixels of an image the server calls %s',
  async (contentType) => {
    const large = await sharp({
      create: { width: 4_000, height: 3_000, channels: 3, background: '#123456' },
    })
      .png()
      .toBuffer()
    const { body } = await optimizePdfImageResource(large, contentType)
    const { width } = await sharp(body).metadata()
    expect(width).toBeLessThanOrEqual(PDF_RESOURCE_LIMITS.imageDimension)
  },
)

it('refuses an image it cannot measure and leaves SVG alone', async () => {
  await expect(
    optimizePdfImageResource(Buffer.from('BM not an image'), 'image/bmp'),
  ).rejects.toThrow()
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')
  expect(await optimizePdfImageResource(svg, 'image/svg+xml; charset=utf-8')).toMatchObject({
    body: svg,
  })
})

it('limits images embedded in the document too', async () => {
  const image = (width: number) =>
    sharp({ create: { width, height: 10, channels: 3, background: '#123456' } })
      .png()
      .toBuffer()
  const large = await image(4_000)
  const small = `data:image/png;base64,${(await image(20)).toString('base64')}`
  const svg = 'data:image/svg+xml,%3Csvg/%3E'
  const percent = [...large].map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join('')
  const html = await limitEmbeddedImages(
    `<img src="data:image/png;base64,${large.toString('base64')}">` +
      `<img src="DATA:image/x-any,${percent}"><img src="${small}"><img src="${svg}">`,
  )
  expect(html).toContain(small)
  expect(html).toContain(svg)
  const widths = []
  for (const [url] of html.matchAll(/data:image\/(?!svg)[^"]+/gi))
    widths.push((await sharp(Buffer.from(url.split(',')[1]!, 'base64')).metadata()).width)
  expect(widths).toEqual([2_048, 2_048, 20])
  expect(await limitEmbeddedImages('<img src="data:image/png;base64,AAAA">')).toBe(
    '<img src="data:,">',
  )
})

it('never asks the egress proxy for more than it will allow', () => {
  // secureFetch validates the requested ceiling and throws if it exceeds its
  // own, so requesting the full upload allowance broke every proxied fetch.
  expect(Math.min(PDF_RESOURCE_LIMITS.singleBytes, MAX_SECURE_FETCH_RESPONSE_BYTES)).toBe(
    MAX_SECURE_FETCH_RESPONSE_BYTES,
  )
  expect(MAX_SECURE_FETCH_RESPONSE_BYTES).toBeLessThan(PDF_RESOURCE_LIMITS.singleBytes)
})

describe('PDF browser discovery', () => {
  it('prefers PUPPETEER_EXECUTABLE_PATH on every platform', () => {
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      expect(
        chromiumExecutableCandidates(platform, { PUPPETEER_EXECUTABLE_PATH: '/opt/chrome' })[0],
      ).toBe('/opt/chrome')
    }
  })

  it('probes the Docker shell first, then system Chrome, Chromium and Edge on Linux', () => {
    const candidates = chromiumExecutableCandidates('linux', {})
    expect(candidates[0]).toBe('/usr/local/bin/chrome-headless-shell')
    expect(candidates).toEqual(
      expect.arrayContaining([
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/snap/bin/chromium',
        '/usr/bin/microsoft-edge-stable',
      ]),
    )
  })

  it('probes Chrome and the always-present Edge under the Windows install roots', () => {
    const candidates = chromiumExecutableCandidates('win32', {
      PROGRAMFILES: 'C:\\Program Files',
      'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
      LOCALAPPDATA: 'C:\\Users\\crew\\AppData\\Local',
    })
    expect(candidates).toEqual([
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Users\\crew\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Users\\crew\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe',
    ])
  })
})
