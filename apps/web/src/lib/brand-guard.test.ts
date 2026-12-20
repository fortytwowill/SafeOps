// Guards the SafeOps brand seam (docs/adr/0006). A string that names the upstream product must either
// be a catalogued literal (the seam renders it as SafeOps) or be on the allowlist below.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { getAppMessages, systemMessageKey } from '@beaconhs/i18n/messages'
import { UPSTREAM_PRODUCT_NAME } from '@beaconhs/safeops-brand'
import type { RequestContext } from '@beaconhs/tenant'
import { assistantSystemPrompt } from '@/lib/assistant/system-prompt'
import { groupedManualArticles } from '@/lib/manual/registry'

const repository = resolve(import.meta.dirname, '../../../..')
const ROOTS = ['apps/web/src', 'apps/web/public', 'apps/worker/src', ...packageSourceRoots()]
const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', '.next', '.turbo', 'messages', 'etl'])

/** Kept on purpose: identifiers, wire formats and operator tooling that are not product copy. */
const ALLOWED: ReadonlyArray<{ file: string; snippet: string; reason: string }> = [
  { file: 'packages/safeops-brand/', snippet: UPSTREAM_PRODUCT_NAME, reason: 'the seam itself' },
  { file: 'packages/db/src/migrate.ts', snippet: UPSTREAM_PRODUCT_NAME, reason: 'operator log' },
  {
    file: 'packages/db/src/migration-state.ts',
    snippet: UPSTREAM_PRODUCT_NAME,
    reason: 'error text',
  },
  {
    file: 'packages/storage/src/index.ts',
    snippet: UPSTREAM_PRODUCT_NAME,
    reason: 'bucket marker',
  },
  { file: '', snippet: 'BeaconHS_Relayout', reason: 'stored layout identifier' },
  { file: '', snippet: 'X-BeaconHS-Export-Row-Limit', reason: 'response header contract' },
  {
    file: 'apps/web/src/lib/manual/content/',
    snippet: UPSTREAM_PRODUCT_NAME,
    reason: 'guide text; manual/registry.ts renders it as SafeOps (checked below)',
  },
  // Uncatalogued UI copy; branch safeops/i18n-foundation catalogues these and removes the entries.
  { file: 'apps/web/src/app/invite/status/page.tsx', snippet: UPSTREAM_PRODUCT_NAME, reason: 'UI' },
  {
    file: 'apps/web/src/app/(app)/notifications/preferences/_push-toggle.tsx',
    snippet: UPSTREAM_PRODUCT_NAME,
    reason: 'UI',
  },
  {
    file: 'apps/web/src/app/(app)/admin/integrations/outbound/[id]/_builder.client.tsx',
    snippet: UPSTREAM_PRODUCT_NAME,
    reason: 'UI',
  },
  {
    file: 'apps/web/src/lib/training-external-url.ts',
    snippet: UPSTREAM_PRODUCT_NAME,
    reason: 'UI',
  },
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
    } else if (/\.(?:[cm]?[tj]sx?)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      yield file
    }
  }
}

/** Text of every string literal, template and JSX text node that names the upstream product. */
function upstreamNameLiterals(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  if (!text.includes(UPSTREAM_PRODUCT_NAME)) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const value = ts.isJsxText(node) ? node.getText(source) : node.text
      if (value.includes(UPSTREAM_PRODUCT_NAME)) found.push(value)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function stringLeaves(value: unknown, path = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]]
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) =>
    stringLeaves(child, path ? `${path}.${key}` : key),
  )
}

describe('SafeOps brand seam', () => {
  const catalogue = getAppMessages('en').Generated as Record<string, string>
  const upstreamCatalogue = JSON.parse(
    readFileSync(join(repository, 'packages/i18n/src/messages/en.json'), 'utf8'),
  ).Generated as Record<string, string>

  it('leaves no uncatalogued string that names the upstream product', () => {
    const violations: string[] = []
    for (const root of ROOTS) {
      for (const file of sourceFiles(join(repository, root))) {
        const path = relative(repository, file)
        for (const literal of upstreamNameLiterals(file)) {
          const allowed = ALLOWED.some(
            (entry) => path.startsWith(entry.file) && literal.includes(entry.snippet),
          )
          const catalogued = upstreamCatalogue[systemMessageKey(literal)] !== undefined
          if (!allowed && !catalogued) violations.push(`${path}: ${literal.slice(0, 80)}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('renders no catalogue string under the upstream name in any locale', () => {
    for (const locale of ['en', 'fr', 'es'] as const) {
      const leaves = stringLeaves(getAppMessages(locale))
      expect(leaves.filter(([, value]) => value.includes(UPSTREAM_PRODUCT_NAME))).toEqual([])
    }
  })

  it('renames the brand entry and keeps the upstream catalogue key intact', () => {
    expect(catalogue.m_1721f79d9a7f66).toBe('SafeOps')
    expect(upstreamCatalogue.m_1721f79d9a7f66).toBe(UPSTREAM_PRODUCT_NAME)
    expect(systemMessageKey(UPSTREAM_PRODUCT_NAME)).toBe('m_1721f79d9a7f66')
  })

  it('builds the assistant prompt under the SafeOps name', () => {
    const prompt = assistantSystemPrompt({
      orgName: 'Acme',
      userName: 'Sam',
      today: '2026-12-20',
      canWrite: true,
    })
    expect(prompt).toContain('SafeOps')
    expect(prompt).not.toContain(UPSTREAM_PRODUCT_NAME)
  })

  it('renders every user-guide article under the SafeOps name in every locale', () => {
    for (const locale of ['en', 'fr', 'es'] as const) {
      const ctx = { locale, isSuperAdmin: true, permissions: ['*'] } as unknown as RequestContext
      const articles = groupedManualArticles(ctx).flatMap((group) => group.articles)
      expect(articles.length).toBeGreaterThan(20)
      for (const article of articles) {
        const text = `${article.title}\n${article.summary}\n${article.body}`
        expect(text, `${locale}/${article.slug}`).not.toContain(UPSTREAM_PRODUCT_NAME)
      }
    }
  })
})
