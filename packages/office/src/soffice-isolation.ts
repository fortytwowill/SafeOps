// What LibreOffice may see and load while converting a tenant's document. This
// is not a sandbox: the converter still has the host's network and filesystem.

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import JSZip from 'jszip'
import { SaxesParser } from 'saxes'

const PASSED_ENV = [
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'FONTCONFIG_PATH',
  'FONTCONFIG_FILE',
]

/** The converter's whole environment: no application secrets. */
export function sofficeEnv(home: string): NodeJS.ProcessEnv {
  const env: Record<string, string> = { HOME: home, TMPDIR: home }
  for (const name of PASSED_ENV) {
    const value = process.env[name]
    if (value !== undefined) env[name] = value
  }
  return env as NodeJS.ProcessEnv
}

const COMMON = '/org.openoffice.Office.Common/Security/Scripting'
const PROXY = '/org.openoffice.Inet/Settings'
// Port 9 (discard) on loopback: an http(s) load that slips past the link
// settings goes nowhere.
const SETTINGS: [path: string, name: string, value: string | number | boolean][] = [
  [COMMON, 'BlockUntrustedRefererLinks', true],
  [COMMON, 'DisableMacrosExecution', true],
  [COMMON, 'MacroSecurityLevel', 3],
  ['/org.openoffice.Office.Writer/Content/Update', 'Link', 0],
  ['/org.openoffice.Office.Calc/Content/Update', 'Link', 1],
  [PROXY, 'ooInetProxyType', 2],
  [PROXY, 'ooInetHTTPProxyName', '127.0.0.1'],
  [PROXY, 'ooInetHTTPProxyPort', 9],
  [PROXY, 'ooInetHTTPSProxyName', '127.0.0.1'],
  [PROXY, 'ooInetHTTPSProxyPort', 9],
  [PROXY, 'ooInetNoProxy', ''],
]

/** Write a locked-down user profile under `workDir`; returns the soffice switch for it. */
export async function writeSofficeProfile(workDir: string): Promise<string> {
  const profile = join(workDir, 'profile')
  await mkdir(join(profile, 'user'), { recursive: true })
  const items = SETTINGS.map(
    ([path, name, value]) =>
      `<item oor:path="${path}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`,
  )
  await writeFile(
    join(profile, 'user', 'registrymodifications.xcu'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<oor:items xmlns:oor="http://openoffice.org/2001/registry">\n${items.join('\n')}\n</oor:items>\n`,
  )
  return `-env:UserInstallation=${pathToFileURL(profile).href}`
}

const MAX_ENTRIES = 10_000
// Relationship parts are small; a few thousand links fit in well under this.
const MAX_RELS_BYTES = 4 * 1024 * 1024

function readRels(entry: JSZip.JSZipObject): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const stream = entry.nodeStream()
    stream
      .on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size <= MAX_RELS_BYTES) {
          chunks.push(chunk)
          return
        }
        stream.pause()
        reject(new Error(`Word document relationship part is too large: ${entry.name}`))
      })
      .on('error', reject)
      .on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      .resume()
  })
}

/** Drop every relationship that points outside the package, except hyperlinks. */
function withoutExternalLoads(xml: string): string {
  const parser = new SaxesParser({ xmlns: false })
  const parts: string[] = []
  let start = 0
  let kept = 0
  parser.on('opentagstart', () => {
    start = xml.lastIndexOf('<', parser.position - 1)
  })
  parser.on('closetag', (tag) => {
    const attributes = tag.attributes as Record<string, string>
    if (
      tag.name.split(':').pop() !== 'Relationship' ||
      attributes.TargetMode?.toLowerCase() !== 'external' ||
      attributes.Type?.endsWith('/hyperlink')
    ) {
      return
    }
    // A Relationship has no children, so `start` is still its own open tag.
    parts.push(xml.slice(kept, start))
    kept = parser.position
  })
  parser.write(xml).close()
  return parts.join('') + xml.slice(kept)
}

/**
 * The DOCX bytes LibreOffice is allowed to open: a real Word package, rebuilt
 * from what was inspected, with no external loads declared.
 */
export async function sanitizeDocxInput(input: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(input).catch(() => null)
  if (!zip?.file('word/document.xml')) throw new Error('Not a Word document')
  const names = Object.keys(zip.files)
  if (names.length > MAX_ENTRIES) throw new Error('Word document has too many parts')
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.rels')) continue
    const entry = zip.file(name)
    if (!entry) continue
    const xml = await readRels(entry)
    const cleaned = withoutExternalLoads(xml)
    if (cleaned !== xml) zip.file(name, cleaned)
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
