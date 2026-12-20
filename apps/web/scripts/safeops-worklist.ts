// The keys SafeOps must translate (docs/adr/0008): every UI key the client manifest ships, the keys the worker
// references, and the user-guide article bodies (those stay on the server, so the manifest skips them).
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { systemMessageKey } from '@beaconhs/i18n/key'
import { getAppMessages } from '@beaconhs/i18n/messages'
import { collectClientMessageKeys } from './generate-client-messages'

const repository = resolve(fileURLToPath(new URL('../../..', import.meta.url)))

function collectFrom(directory: string, catalogue: Record<string, string>, keys: Set<string>) {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const file = resolve(directory, entry.name)
    if (entry.isDirectory()) {
      if (!['node_modules', 'dist', '.next', '.turbo', 'messages', 'etl'].includes(entry.name))
        collectFrom(file, catalogue, keys)
      continue
    }
    if (!/\.[cm]?tsx?$/.test(entry.name) || /\.(?:test|spec)\./.test(entry.name)) continue
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    )
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const key = /^m_[a-f0-9]{14}$/.test(node.text) ? node.text : systemMessageKey(node.text)
        if (catalogue[key] !== undefined) keys.add(key)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}

export function collectWorklistKeys(): string[] {
  const catalogue = getAppMessages('en').Generated as Record<string, string>
  const keys = new Set(collectClientMessageKeys())
  collectFrom(resolve(repository, 'apps/worker/src'), catalogue, keys)
  collectFrom(resolve(repository, 'apps/web/src/lib/manual/content'), catalogue, keys)
  return [...keys].sort()
}
