import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The pinned browser renders tenant content and gets no distro security
// updates. Raise the floor together with the pin.
const MINIMUM_MAJOR = 159

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')
const pin = (path: string) => /HEADLESS_SHELL_VERSION[=:] *([\d.]+)/.exec(read(path))?.[1]

describe('pinned headless Chrome', () => {
  it('is current enough in the image and identical in CI', () => {
    const image = pin('Dockerfile')
    expect(Number(image?.split('.')[0])).toBeGreaterThanOrEqual(MINIMUM_MAJOR)
    expect(pin('.github/workflows/ci.yml')).toBe(image)
  })
})
