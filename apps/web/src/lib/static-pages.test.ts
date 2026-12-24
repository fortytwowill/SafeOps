import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// These pages are served when the app cannot run, so they inline the mark. A new mark must reach
// them too, and the content security policy would block any script.
it.each(['../../public/offline.html', '../../../../deploy/maintenance.html'])(
  '%s shows the current mark and runs no script',
  (path) => {
    const page = read(path)
    expect(page).toContain(read('../app/icon0.svg').trim())
    expect(page).not.toContain('<script')
  },
)
