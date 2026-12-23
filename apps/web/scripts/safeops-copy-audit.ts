// Audit behind src/i18n/safeops-copy-audit.test.ts. Every first-party sentence a person can read must have a catalogue key (docs/adr/0008). Findings are fixed by
// cataloguing the text in the overlays, translating it at creation with ctx.locale, or (only for text that never
// reaches a user: logs, operator CLI, config errors) listing it in safeops-copy-allowlist.json with a reason.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { getAppMessages, systemMessageKey } from '@beaconhs/i18n/messages'
import allowlist from '../src/i18n/safeops-copy-allowlist.json'

const repository = resolve(import.meta.dirname, '../../..')
const ROOTS = ['apps/web/src', 'apps/worker/src', ...packageSourceRoots()]
const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', '.next', '.turbo', 'messages', 'etl'])

const PROPERTIES = new Set([
  'title',
  'body',
  'label',
  'description',
  'desc',
  'detail',
  'defaultScope',
  'docsHint',
  'toolbarLabel',
  'help',
  'hint',
  'message',
  'error',
  'placeholder',
  'subtitle',
  'summary',
  'text',
  'tooltip',
  'heading',
  'caption',
  'note',
  'warning',
  'success',
  'subject',
  'name',
  'aria-label',
  'alt',
])
const CALLS = new Set(['fail', 'setError'])
const TOAST = /^toast\.\w+$/

function packageSourceRoots(): string[] {
  return readdirSync(join(repository, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'etl')
    .map((entry) => `packages/${entry.name}/src`)
}

function* sourceFiles(directory: string): Generator<string> {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) yield* sourceFiles(file)
    } else if (/\.[cm]?tsx?$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      yield file
    }
  }
}

/** Starts with a capital, has a space, at least 8 characters, no code characters. */
function sentenceLike(value: string): boolean {
  return (
    value.length >= 8 &&
    /^[A-Z]/.test(value) &&
    value.includes(' ') &&
    !/[<>{}`$\\=;|[\]_]|\/\/|https?:|\.\w{2,4}$/.test(value)
  )
}

function stringValue(node: ts.Node | undefined): string | null {
  return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : null
}

function calleeName(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) return expression.text
  if (ts.isPropertyAccessExpression(expression))
    return `${calleeName(expression.expression)}.${expression.name.text}`
  return ''
}

/** Sentence-like literals that a person can read, as `line: text`. */
export function userFacingLiterals(text: string, fileName = 'file.tsx'): Array<[number, string]> {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
  const forwardsErrorMessage = /\berror\.message\b|\be\.message\b|\berr\.message\b/.test(text)
  const found: Array<[number, string]> = []
  const add = (node: ts.Node, value: string | null) => {
    if (value !== null && sentenceLike(value))
      found.push([source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, value])
  }
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node)) {
      const name = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : ''
      if (PROPERTIES.has(name)) add(node.initializer, stringValue(node.initializer))
    } else if (ts.isJsxAttribute(node)) {
      if (PROPERTIES.has(node.name.getText(source)) && node.initializer)
        add(node.initializer, stringValue(node.initializer))
    } else if (ts.isCallExpression(node)) {
      const callee = calleeName(node.expression)
      if (CALLS.has(callee) || TOAST.test(callee)) add(node, stringValue(node.arguments[0]))
      const first = node.arguments[0]
      if (callee === 'csvColumns' && first && ts.isArrayLiteralExpression(first)) {
        for (const element of first.elements) add(element, stringValue(element))
      }
    } else if (ts.isNewExpression(node) && forwardsErrorMessage) {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'Error')
        add(node, stringValue(node.arguments?.[0]))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

export type CopyFinding = { path: string; line: number; text: string }

export function findCopyFindings(): CopyFinding[] {
  const catalogue = getAppMessages('en').Generated as Record<string, string>
  const allowed = allowlist as ReadonlyArray<{ file: string; text?: string; reason: string }>
  const findings: CopyFinding[] = []
  for (const root of ROOTS) {
    for (const file of sourceFiles(join(repository, root))) {
      const path = relative(repository, file)
      const text = readFileSync(file, 'utf8')
      for (const [line, value] of userFacingLiterals(text, file)) {
        if (catalogue[systemMessageKey(value)] !== undefined) continue
        if (allowed.some((entry) => entry.file === path && (!entry.text || entry.text === value)))
          continue
        findings.push({ path, line, text: value })
      }
    }
  }
  return findings
}
