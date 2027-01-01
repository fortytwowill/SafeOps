import { openDocx } from './docx-zip'

// Legacy-imported masters LINK their images instead of embedding them: the
// relationship points at an https URL on the old Beacon's Azure Blob store.
// LibreOffice renders no image for those (and the link dies with the old
// account), so published PDFs silently lost every picture. This module finds
// those external image relationships in any OOXML package (DOCX and PPTX use
// the same relationship machinery) and rewrites them as embedded media parts.

export type ExternalImageRef = {
  /** Zip path of the .rels part, e.g. word/_rels/document.xml.rels */
  relsPath: string
  /** Relationship Id, e.g. rId7 */
  id: string
  url: string
}

export type FetchedImage = { bytes: Buffer; contentType?: string | null }

// Tag patterns stop at the next `<`, so unclosed tags cannot make each one scan the whole part.
const RELATIONSHIP = /<Relationship\b[^<>]*\/>/g
const IMAGE_TYPE = /\/image$/
const CONTENT_TYPES_PATH = '[Content_Types].xml'

const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/x-emf': 'emf',
  'image/x-wmf': 'wmf',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
}
const CONTENT_TYPE_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(EXT_BY_CONTENT_TYPE).map(([type, ext]) => [ext, type]),
)

function attr(tag: string, name: string): string | null {
  const value = new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1]
  if (value === undefined) return null
  return value.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|(quot|apos|gt|lt|amp));/gi,
    (entity, hex, decimal, named) => {
      if (hex !== undefined || decimal !== undefined) {
        const codePoint = hex !== undefined ? Number.parseInt(hex, 16) : Number(decimal)
        return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity
      }
      return ({ quot: '"', apos: "'", gt: '>', lt: '<', amp: '&' } as const)[
        named.toLowerCase() as 'quot' | 'apos' | 'gt' | 'lt' | 'amp'
      ]
    },
  )
}

function isExternalImageRelationship(tag: string): { id: string; url: string } | null {
  const type = attr(tag, 'Type') ?? ''
  if (!IMAGE_TYPE.test(type)) return null
  const target = attr(tag, 'Target') ?? ''
  if (!/^https?:\/\//i.test(target)) return null
  const id = attr(tag, 'Id')
  if (!id) return null
  return { id, url: target }
}

/** Every external (linked, not embedded) image relationship in the package. */
export async function findExternalImages(bytes: Buffer): Promise<ExternalImageRef[]> {
  const { zip, read } = await openDocx(bytes)
  const refs: ExternalImageRef[] = []
  for (const path of Object.keys(zip.files)) {
    if (!path.endsWith('.rels')) continue
    const xml = await read(path)
    if (xml === null) continue
    for (const tag of xml.match(RELATIONSHIP) ?? []) {
      const found = isExternalImageRelationship(tag)
      if (found) refs.push({ relsPath: path, ...found })
    }
  }
  return refs
}

/** Directory of the part a .rels file belongs to (word, word/charts, ppt/slides…). */
function sourcePartDir(relsPath: string): string {
  // word/_rels/document.xml.rels → word/document.xml → dir "word"
  const part = relsPath.replace(/\/_rels\//, '/').replace(/\.rels$/, '')
  const slash = part.lastIndexOf('/')
  return slash === -1 ? '' : part.slice(0, slash)
}

/** Zip path where media for this package root lives (word/media, ppt/media). */
function mediaDir(relsPath: string): string {
  const root = relsPath.split('/')[0] ?? ''
  return root ? `${root}/media` : 'media'
}

/** Relationship Target for a media part, relative to the source part's folder. */
function relativeTarget(relsPath: string, mediaPath: string): string {
  const from = sourcePartDir(relsPath).split('/').filter(Boolean)
  const to = mediaPath.split('/').filter(Boolean)
  let common = 0
  while (common < from.length && common < to.length && from[common] === to[common]) common++
  const ups = from.length - common
  return [...Array<string>(ups).fill('..'), ...to.slice(common)].join('/')
}

function extensionFor(url: string, contentType?: string | null): string {
  const fromType = contentType?.split(';')[0]?.trim().toLowerCase()
  if (fromType && EXT_BY_CONTENT_TYPE[fromType]) return EXT_BY_CONTENT_TYPE[fromType]!
  const clean = url.split(/[?#]/)[0] ?? ''
  const ext = clean.split('.').pop()?.toLowerCase() ?? ''
  if (CONTENT_TYPE_BY_EXT[ext] || ext === 'jpeg') return ext === 'jpeg' ? 'jpg' : ext
  return 'png'
}

function ensureContentType(contentTypesXml: string, ext: string): string {
  if (new RegExp(`<Default\\b[^<>]*\\bExtension="${ext}"`, 'i').test(contentTypesXml)) {
    return contentTypesXml
  }
  const type = CONTENT_TYPE_BY_EXT[ext] ?? 'image/png'
  return contentTypesXml.replace(
    '</Types>',
    `<Default Extension="${ext}" ContentType="${type}"/></Types>`,
  )
}

/** The part a .rels file describes (word/_rels/document.xml.rels → word/document.xml). */
function sourcePartPath(relsPath: string): string {
  return relsPath.replace(/\/_rels\//, '/').replace(/\.rels$/, '')
}

const BLIP = /<(?:[A-Za-z0-9]+:)?blip\b[^<>]*>/g

/**
 * A DrawingML picture LINKS its image with `r:link` and EMBEDS it with
 * `r:embed`. Once a relationship points inside the package, its pictures must
 * use `r:embed` — renderers ignore a `r:link` to a package part, so the
 * picture silently disappears even though the media is in the file.
 */
function linksToEmbeds(xml: string, ids: ReadonlySet<string>): { xml: string; changed: number } {
  let changed = 0
  const next = xml.replace(BLIP, (tag) => {
    const link = /\s([A-Za-z0-9]+):link="([^"]*)"/.exec(tag)
    if (!link || !ids.has(link[2]!)) return tag
    changed++
    const prefix = link[1]!
    const withoutLink = tag.replace(link[0], '')
    const embedAttr = new RegExp(`\\s${prefix}:embed="[^"]*"`)
    return embedAttr.test(withoutLink)
      ? withoutLink.replace(embedAttr, () => ` ${prefix}:embed="${link[2]}"`)
      : withoutLink.replace(
          /^<(?:[A-Za-z0-9]+:)?blip\b/,
          (name) => `${name} ${prefix}:embed="${link[2]}"`,
        )
  })
  return { xml: next, changed }
}

/** Package-internal image relationships of one part: id → zip path of the media. */
function internalImageTargets(relsPath: string, relsXml: string): Map<string, string> {
  const targets = new Map<string, string>()
  const dir = sourcePartDir(relsPath).split('/').filter(Boolean)
  for (const tag of relsXml.match(RELATIONSHIP) ?? []) {
    if (!IMAGE_TYPE.test(attr(tag, 'Type') ?? '')) continue
    if ((attr(tag, 'TargetMode') ?? '').toLowerCase() === 'external') continue
    const id = attr(tag, 'Id')
    const target = attr(tag, 'Target')
    if (!id || !target) continue
    const segments = target.startsWith('/') ? [] : [...dir]
    for (const segment of target.replace(/^\//, '').split('/')) {
      if (segment === '..') segments.pop()
      else if (segment && segment !== '.') segments.push(segment)
    }
    targets.set(id, segments.join('/'))
  }
  return targets
}

/** Pixel size of a PNG, JPEG, GIF or BMP image; null for anything else. */
function imagePixelSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  if (bytes.length >= 10 && bytes.toString('latin1', 0, 3) === 'GIF') {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
  }
  if (bytes.length >= 26 && bytes.toString('latin1', 0, 2) === 'BM') {
    return { width: Math.abs(bytes.readInt32LE(18)), height: Math.abs(bytes.readInt32LE(22)) }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length && bytes[offset] === 0xff) {
      const marker = bytes[offset + 1]!
      const length = bytes.readUInt16BE(offset + 2)
      const isFrame =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isFrame) {
        return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) }
      }
      offset += 2 + length
    }
  }
  return null
}

const DRAWING = /<w:drawing>(?:(?!<w:drawing>)[\s\S])*?<\/w:drawing>/g
const EXTENT = /<wp:extent\b[^<>]*>/
const SHAPE_EXTENT = /<a:ext\b[^<>]*>/g
const SRC_RECT = /<(?:[A-Za-z0-9]+:)?srcRect\b[^<>]*>/
// Letter page inside default margins; pictures larger than this are scaled down.
const MAX_CX = 5_943_600
const MAX_CY = 8_229_600

/**
 * The legacy export gave every linked picture a placeholder height, so once
 * the picture renders it is squashed. Restore each embedded picture's aspect
 * ratio from its image: keep the authored width (within the page), derive
 * the height. Pictures already within 2% of their image's shape are untouched.
 */
function embeddedMediaPath(drawing: string, targets: ReadonlyMap<string, string>) {
  for (const blip of drawing.match(BLIP) ?? []) {
    const id = /\s[A-Za-z0-9]+:embed="([^"]*)"/.exec(blip)?.[1]
    if (id) return targets.get(id)
  }
  return undefined
}

function sourceCrop(drawing: string): { width: number; height: number } {
  const tag = SRC_RECT.exec(drawing)?.[0]
  if (!tag) return { width: 1, height: 1 }
  const fraction = (name: string) => {
    const value = Number(attr(tag, name) ?? 0)
    return Number.isFinite(value) ? value / 100_000 : 0
  }
  const width = 1 - fraction('l') - fraction('r')
  const height = 1 - fraction('t') - fraction('b')
  return width > 0 && height > 0 ? { width, height } : { width: 1, height: 1 }
}

async function fitPictureExtents(
  docx: Awaited<ReturnType<typeof openDocx>>,
  xml: string,
  targets: ReadonlyMap<string, string>,
): Promise<{ xml: string; changed: number }> {
  const sizes = new Map<string, { width: number; height: number } | null>()
  for (const drawing of xml.match(DRAWING) ?? []) {
    const mediaPath = embeddedMediaPath(drawing, targets)
    if (!mediaPath || sizes.has(mediaPath)) continue
    const media = await docx.readBytes(mediaPath)
    sizes.set(mediaPath, media ? imagePixelSize(media) : null)
  }
  let changed = 0
  const next = xml.replace(DRAWING, (drawing) => {
    const size = sizes.get(embeddedMediaPath(drawing, targets) ?? '')
    const extent = EXTENT.exec(drawing)?.[0] ?? ''
    let cx = Number(attr(extent, 'cx') ?? 0)
    let cy = Number(attr(extent, 'cy') ?? 0)
    if (!size || size.width <= 0 || size.height <= 0 || !(cx > 0) || Number.isNaN(cy)) {
      return drawing
    }
    const crop = sourceCrop(drawing)
    const ratio = (size.height / size.width) * (crop.height / crop.width)
    if (Math.abs(cy / cx - ratio) / ratio <= 0.02) return drawing
    cx = Math.min(cx, MAX_CX)
    cy = Math.round(cx * ratio)
    if (cy > MAX_CY) {
      cx = Math.round((cx * MAX_CY) / cy)
      cy = MAX_CY
    }
    const resize = (tag: string) =>
      tag.replace(/\bcx="\d+"/, `cx="${cx}"`).replace(/\bcy="\d+"/, `cy="${cy}"`)
    let resized = false
    const fitted = drawing.replace(EXTENT, resize).replace(SHAPE_EXTENT, (tag) => {
      // Extension lists use the same element without a size.
      if (resized || attr(tag, 'cx') === null) return tag
      resized = true
      return resize(tag)
    })
    if (fitted !== drawing) changed++
    return fitted
  })
  return { xml: next, changed }
}

/**
 * Repair pictures an earlier embed pass left broken: those still `r:link`ing
 * an image that is now inside the package, and those still carrying the
 * legacy placeholder size. Returns the input unchanged when nothing needs it.
 */
export async function repairLinkedEmbeddedImages(
  bytes: Buffer,
): Promise<{ bytes: Buffer; repaired: number }> {
  const docx = await openDocx(bytes)
  const { zip, read } = docx
  let repaired = 0
  for (const relsPath of Object.keys(zip.files)) {
    if (!relsPath.endsWith('.rels')) continue
    const relsXml = await read(relsPath)
    if (!relsXml) continue
    const targets = internalImageTargets(relsPath, relsXml)
    if (targets.size === 0) continue
    const partPath = sourcePartPath(relsPath)
    const original = await read(partPath)
    if (original === null) continue
    const relinked = linksToEmbeds(original, new Set(targets.keys()))
    const fitted = await fitPictureExtents(docx, relinked.xml, targets)
    if (fitted.xml === original) continue
    repaired += Math.max(relinked.changed, fitted.changed)
    zip.file(partPath, fitted.xml)
  }
  if (repaired === 0) return { bytes, repaired }
  return {
    bytes: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    repaired,
  }
}

function rewriteRelationship(tag: string, target: string): string {
  return tag.replace(/\sTargetMode="[^"]*"/, '').replace(/Target="[^"]*"/, `Target="${target}"`)
}

export type EmbedResult = {
  bytes: Buffer
  embedded: { url: string; mediaPath: string }[]
  failed: { url: string; error: string }[]
}

/**
 * Download every externally linked image and embed it as a media part,
 * rewriting its relationship to point inside the package. Idempotent: a
 * package with no external image relationships comes back byte-identical,
 * and a failed download leaves that relationship untouched (reported in
 * `failed`) so a later run can retry it.
 */
export async function embedExternalImages(
  bytes: Buffer,
  fetchImage: (url: string) => Promise<FetchedImage | null>,
): Promise<EmbedResult> {
  const refs = await findExternalImages(bytes)
  if (refs.length === 0) return { bytes, embedded: [], failed: [] }

  const docx = await openDocx(bytes)
  const { zip, read } = docx
  const usedNames = new Set(Object.keys(zip.files))
  // One download per URL even when several slides/pages link the same image,
  // and one media part per URL (relationships in different parts can share it).
  const mediaByUrl = new Map<string, string>()
  const embedded: EmbedResult['embedded'] = []
  const failed: EmbedResult['failed'] = []
  const failedUrls = new Set<string>()
  const extensions = new Set<string>()
  let counter = 0

  const relsChanges = new Map<string, Map<string, string>>() // relsPath → relId → new target
  for (const ref of refs) {
    let mediaPath = mediaByUrl.get(ref.url)
    if (!mediaPath) {
      if (failedUrls.has(ref.url)) continue
      let fetched: FetchedImage | null
      try {
        fetched = await fetchImage(ref.url)
      } catch (error) {
        fetched = null
        failed.push({
          url: ref.url,
          error: error instanceof Error ? error.message : String(error),
        })
        failedUrls.add(ref.url)
        continue
      }
      if (!fetched || fetched.bytes.length === 0) {
        failed.push({ url: ref.url, error: 'Download returned no bytes' })
        failedUrls.add(ref.url)
        continue
      }
      const ext = extensionFor(ref.url, fetched.contentType)
      extensions.add(ext)
      const dir = mediaDir(ref.relsPath)
      do {
        counter++
        mediaPath = `${dir}/embedded-image-${counter}.${ext}`
      } while (usedNames.has(mediaPath))
      usedNames.add(mediaPath)
      zip.file(mediaPath, fetched.bytes)
      mediaByUrl.set(ref.url, mediaPath)
      embedded.push({ url: ref.url, mediaPath })
    }
    const perRels = relsChanges.get(ref.relsPath) ?? new Map<string, string>()
    perRels.set(ref.id, relativeTarget(ref.relsPath, mediaPath))
    relsChanges.set(ref.relsPath, perRels)
  }

  if (embedded.length === 0) return { bytes, embedded, failed }

  for (const [relsPath, changes] of relsChanges) {
    const xml = await read(relsPath)
    if (xml === null) continue
    const next = xml.replace(RELATIONSHIP, (tag) => {
      const found = isExternalImageRelationship(tag)
      if (!found) return tag
      const target = changes.get(found.id)
      return target ? rewriteRelationship(tag, target) : tag
    })
    if (next !== xml) zip.file(relsPath, next)
    const partPath = sourcePartPath(relsPath)
    const original = await read(partPath)
    if (original !== null) {
      const relinked = linksToEmbeds(original, new Set(changes.keys()))
      const fitted = await fitPictureExtents(
        docx,
        relinked.xml,
        internalImageTargets(relsPath, next),
      )
      if (fitted.xml !== original) zip.file(partPath, fitted.xml)
    }
  }

  let xml = await read(CONTENT_TYPES_PATH)
  if (xml !== null) {
    for (const ext of extensions) xml = ensureContentType(xml, ext)
    zip.file(CONTENT_TYPES_PATH, xml)
  }

  return {
    bytes: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    embedded,
    failed,
  }
}
