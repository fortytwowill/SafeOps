import { describe, expect, it } from 'vitest'
import { createWalletDesignDocument } from '@beaconhs/design-studio'
import { renderDesignDocumentPngs } from './index'

// A cold Chromium launch plus two 300-DPI screenshots can exceed Vitest's
// default timeout on shared CI runners. The package runs test files serially
// so Chromium render regressions do not compete for runner resources.
const RENDER_TEST_TIMEOUT_MS = 180_000

describe('design studio PNG rendering', () => {
  it(
    'renders only the two card faces and refuses a poster-sized one',
    async () => {
      const card = createWalletDesignDocument({
        primary: '#174033',
        accent: '#d98a1f',
        paper: '#f7fbf7',
        typeface: 'technical',
      })
      const data = { tenantName: 'SafeOps', recipientFullName: 'Alex', credentialName: 'Card' }
      const [front, back] = card.artboards
      const render = (artboards: typeof card.artboards) =>
        renderDesignDocumentPngs({ document: { ...card, artboards }, data, dpi: 300 })

      await expect(render([{ ...front!, width: 40, height: 13 }])).rejects.toThrow(/too large/)
      expect(await render([front!, back!, { ...front!, id: 'extra' }])).toHaveLength(2)
    },
    RENDER_TEST_TIMEOUT_MS,
  )

  it(
    'renders both CR80 faces at printer resolution',
    async () => {
      const document = createWalletDesignDocument({
        primary: '#174033',
        accent: '#d98a1f',
        paper: '#f7fbf7',
        typeface: 'technical',
      })
      const images = await renderDesignDocumentPngs({
        document,
        data: {
          tenantName: 'SafeOps',
          recipientFullName: 'Alex Worker',
          credentialName: 'Site Orientation',
        },
        dpi: 300,
      })

      expect(images).toHaveLength(2)
      for (const image of images) {
        expect(image.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
        expect(image.readUInt32BE(16)).toBeGreaterThanOrEqual(1000)
        expect(image.readUInt32BE(20)).toBeGreaterThanOrEqual(630)
      }
    },
    RENDER_TEST_TIMEOUT_MS,
  )
})
