// Guards the SafeOps colour map (docs/adr/0007): the upstream teal brand hexes must not come back.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const repository = resolve(import.meta.dirname, '../../../..')
const OLD_BRAND_HEXES = [
  '0f766e',
  '0d9488',
  '115e59',
  '134e4a',
  '14b8a6',
  '2dd4bf',
  '5eead4',
  '99f6e4',
  'ccfbf1',
  'f0fdfa',
  '1b2b4a',
]
const PATTERN = new RegExp(`#(?:${OLD_BRAND_HEXES.join('|')})\\b`, 'i')
const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', '.next', '.turbo', 'messages', 'etl'])

/** Kept on purpose: a data palette, swatches, an example in an error message, schema comments. */
const ALLOWED_FILES = [
  'apps/web/src/app/(app)/insights/_viz/viz-chart.client.tsx',
  'apps/web/src/app/(app)/insights/_widgets.ts',
  'apps/web/src/app/(app)/training/_editor/ribbon.tsx',
  'apps/web/src/lib/credential-design-write.ts',
  'packages/db/src/schema/document-types.ts',
  'packages/db/src/schema/people-groups.ts',
]

function* sourceFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) yield* sourceFiles(file)
    } else if (
      /\.(?:[cm]?[tj]sx?|css)$/.test(entry.name) &&
      !/\.(?:test|spec)\./.test(entry.name)
    ) {
      yield file
    }
  }
}

describe('SafeOps colours', () => {
  it('no upstream teal brand hex is left outside the documented exceptions', () => {
    const offenders: string[] = []
    const roots = [
      'apps/web/src',
      'apps/worker/src',
      'deploy',
      ...readdirSync(join(repository, 'packages')).map((name) => `packages/${name}/src`),
    ]
    for (const root of roots) {
      try {
        for (const file of sourceFiles(join(repository, root))) {
          const path = relative(repository, file)
          if (ALLOWED_FILES.includes(path)) continue
          if (PATTERN.test(readFileSync(file, 'utf8'))) offenders.push(path)
        }
      } catch {
        // a package without src/
      }
    }
    expect(offenders).toEqual([])
  })

  it('the teal scale renders as SafeOps blue', () => {
    const css = readFileSync(join(repository, 'apps/web/src/app/safeops-theme.css'), 'utf8')
    expect(css).toContain('--color-teal-700: #1971c2;')
  })
})
