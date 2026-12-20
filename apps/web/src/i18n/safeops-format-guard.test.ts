// Guards locale-aware formatting (docs/adr/0008). User-visible dates and numbers must be formatted with the
// BCP 47 tag from INTL_LOCALE (`en`, `fr-CA`, `es-419`), held in a variable named `intlTag`. The stored locale
// code (`fr`) or no tag at all picks the server's or browser's language instead of the reader's.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const repository = resolve(import.meta.dirname, '../../../..')
const ROOTS = ['apps/web/src', 'apps/worker/src', ...packageSourceRoots()]
const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', '.next', '.turbo', 'messages', 'etl'])
const TO_LOCALE = new Set(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])
const INTL_CLASSES = new Set([
  'DateTimeFormat',
  'NumberFormat',
  'RelativeTimeFormat',
  'ListFormat',
  'PluralRules',
  'Collator',
])

/** Machine formats (stable ISO dates, zone arithmetic, wire values), not text a person reads. */
const MACHINE_FORMAT: ReadonlyArray<{ file: string; reason: string }> = [
  { file: 'apps/web/src/lib/datetime.ts', reason: 'offset arithmetic and ISO dates' },
  {
    file: 'apps/web/src/app/(app)/documents/[id]/page.tsx',
    reason: 'yyyy-mm-dd key stored in the database',
  },
  { file: 'apps/web/src/lib/reminder-schedule.ts', reason: 'zone validation' },
  { file: 'apps/web/src/app/(app)/account/actions.ts', reason: 'zone validation' },
  { file: 'apps/web/src/app/(app)/platform/users/_actions.ts', reason: 'zone validation' },
  { file: 'apps/web/src/app/(app)/dashboard/page.tsx', reason: 'zone parts for a greeting hour' },
  { file: 'apps/web/src/app/(app)/journals/_lib.ts', reason: 'ISO day key' },
  { file: 'apps/web/src/lib/inspection-response-config.ts', reason: 'ISO day key' },
  { file: 'packages/briefs/src/window.ts', reason: 'ISO day key' },
  { file: 'packages/compliance/src/schedule.ts', reason: 'zone parts' },
  { file: 'packages/integrations/src/class-days.ts', reason: 'zone parts' },
  { file: 'packages/db/src/seed.ts', reason: 'demo data labels' },
  { file: 'packages/reports/src/presentation.ts', reason: 'zone validation and file-name parts' },
]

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

function intlTagViolations(text: string, fileName = 'file.tsx'): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const check = (node: ts.CallExpression | ts.NewExpression, label: string) => {
    const first = node.arguments?.[0]
    const ok = first !== undefined && /\bintlTag\b|\bINTL_LOCALE\b/.test(first.getText(source))
    if (!ok) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
      found.push(`${label} at line ${line + 1}: ${node.getText(source).slice(0, 80)}`)
    }
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression
      if (ts.isPropertyAccessExpression(callee)) {
        if (ts.isCallExpression(node) && TO_LOCALE.has(callee.name.text)) {
          check(node, callee.name.text)
        } else if (
          ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === 'Intl' &&
          INTL_CLASSES.has(callee.name.text)
        ) {
          check(node, `Intl.${callee.name.text}`)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('locale-aware formatting', () => {
  it('rejects the calls that pick the wrong language and accepts an intlTag', () => {
    expect(intlTagViolations('new Date().toLocaleString()')).toHaveLength(1)
    expect(intlTagViolations('n.toLocaleString(undefined, {})')).toHaveLength(1)
    expect(intlTagViolations('d.toLocaleDateString([], {})')).toHaveLength(1)
    expect(intlTagViolations('new Intl.NumberFormat(ctx.locale)')).toHaveLength(1)
    expect(intlTagViolations("new Intl.DateTimeFormat('en-CA')")).toHaveLength(1)
    expect(intlTagViolations('n.toLocaleString(intlTag)')).toEqual([])
    expect(intlTagViolations('new Intl.NumberFormat(INTL_LOCALE[ctx.locale])')).toEqual([])
  })

  it('every user-visible date and number uses the INTL_LOCALE tag', () => {
    const allowed = new Set(MACHINE_FORMAT.map((entry) => entry.file))
    const violations: string[] = []
    for (const root of ROOTS) {
      for (const file of sourceFiles(join(repository, root))) {
        const path = relative(repository, file)
        if (allowed.has(path)) continue
        const text = readFileSync(file, 'utf8')
        if (!text.includes('toLocale') && !text.includes('Intl.')) continue
        for (const violation of intlTagViolations(text, file))
          violations.push(`${path}: ${violation}`)
      }
    }
    expect(violations).toEqual([])
  })
})
