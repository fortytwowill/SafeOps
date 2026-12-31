import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { MantineProvider } from '@mantine/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SignaturePad } from './signature-pad'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  Image: class {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null

    set src(_value: string) {
      this.onload?.()
    }
  },
  IS_REACT_ACT_ENVIRONMENT: true,
})

const drawImage = vi.fn()
vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  drawImage,
  lineCap: 'round',
  lineJoin: 'round',
  strokeStyle: '',
  fillStyle: '',
} as unknown as CanvasRenderingContext2D)

afterEach(() => {
  drawImage.mockClear()
})

describe('SignaturePad', () => {
  it('repaints the existing value when enabled canvas remounts at its default size', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const value = 'data:image/png;base64,signature'

    try {
      await act(async () => {
        root.render(
          <MantineProvider>
            <SignaturePad value={value} onChange={() => {}} disabled />
          </MantineProvider>,
        )
      })
      const wrapper = container.firstElementChild as HTMLDivElement
      Object.defineProperty(wrapper, 'clientWidth', { configurable: true, value: 300 })

      await act(async () => {
        root.render(
          <MantineProvider>
            <SignaturePad value={value} onChange={() => {}} height={150} />
          </MantineProvider>,
        )
      })

      expect(drawImage).toHaveBeenCalled()
    } finally {
      await act(async () => root.unmount())
      container.remove()
    }
  })
})
