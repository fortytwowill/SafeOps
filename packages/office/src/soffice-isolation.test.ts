import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'

// A stand-in converter that records what it was given.
let dir: string
let sofficeConvert: typeof import('./index').sofficeConvert

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bhs-fake-soffice-'))
  const fake = join(dir, 'soffice')
  await writeFile(
    fake,
    `#!/bin/sh
env > "${dir}/env"
printf '%s\\n' "$@" > "${dir}/args"
cat "\${1#-env:UserInstallation=file://}/user/registrymodifications.xcu" > "${dir}/profile" 2>/dev/null
for last; do :; done
cp "$last" "${dir}/input"
echo converted > "\${last%.*}.pdf"
`,
  )
  await chmod(fake, 0o755)
  vi.stubEnv('SOFFICE_PATH', fake)
  vi.stubEnv('DATABASE_URL', 'postgresql://secret')
  vi.stubEnv('BETTER_AUTH_SECRET', 'secret')
  vi.resetModules()
  ;({ sofficeConvert } = await import('./index'))
})

afterAll(async () => {
  vi.unstubAllEnvs()
  await rm(dir, { recursive: true, force: true })
})

const rel = (id: string, type: string, target: string, external = true) =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`

async function docx(): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('word/document.xml', '<w:document/>')
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0"?><Relationships>${[
      rel('r1', 'image', 'http://10.0.0.1/a.png'),
      rel('r2', 'oleObject', 'file:///etc/passwd').replace('External', 'Extern&#97;l'),
      rel('r3', 'hyperlink', 'https://example.com/'),
      rel('r4', 'image', 'media/b.png', false),
    ].join('')}</Relationships>`,
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

describe('sofficeConvert isolation', () => {
  it('passes no application secrets and a profile that blocks linked content', async () => {
    await sofficeConvert(await docx(), 'document.docx', 'pdf')
    const env = await readFile(join(dir, 'env'), 'utf8')
    expect(env).not.toMatch(/DATABASE_URL|BETTER_AUTH_SECRET|secret/)
    expect(await readFile(join(dir, 'profile'), 'utf8')).toContain('BlockUntrustedRefererLinks')
    expect(await readFile(join(dir, 'args'), 'utf8')).toContain('--infilter=MS Word 2007 XML')
  })

  it('removes external loads from the package but keeps hyperlinks and parts', async () => {
    await sofficeConvert(await docx(), 'document.docx', 'pdf')
    const seen = await JSZip.loadAsync(await readFile(join(dir, 'input')))
    const rels = await seen.file('word/_rels/document.xml.rels')!.async('string')
    expect([...rels.matchAll(/Id="(r\d)"/g)].map((m) => m[1])).toEqual(['r3', 'r4'])
  })

  it('refuses a .docx that is another format', async () => {
    const odt = new JSZip()
    odt.file('content.xml', '<office:document-content/>')
    for (const input of [await odt.generateAsync({ type: 'nodebuffer' }), Buffer.from('<html>')]) {
      await expect(sofficeConvert(input, 'document.docx', 'pdf')).rejects.toThrow(
        'Not a Word document',
      )
    }
  })
})
