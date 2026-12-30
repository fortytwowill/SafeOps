// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Drawer } from '../../../../packages/ui/src/drawer'
import { Select } from '../../../../packages/ui/src/select'

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  vi.unstubAllGlobals()
})

it('a controlled select updates a builder field inside a fieldset', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const mount = document.createElement('div')
  document.body.append(mount)
  const root = createRoot(mount)
  dispose = () => {
    act(() => root.unmount())
    mount.remove()
  }
  function Harness() {
    const [value, setValue] = useState('')
    return (
      <fieldset>
        <Select value={value} onChange={(event) => setValue(event.target.value)}>
          <option value="">Choose</option>
          <option value="FallArrest">Fall arrest</option>
          <option value="TravelRestraint">Travel restraint</option>
        </Select>
        <output>{value}</output>
      </fieldset>
    )
  }
  await act(async () => root.render(<Harness />))
  await act(async () => mount.querySelector<HTMLButtonElement>('button')!.click())
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (element) => element.textContent?.includes('Fall arrest'),
  )
  expect(option).toBeDefined()
  await act(async () => option!.click())
  expect(mount.querySelector('output')?.textContent).toBe('FallArrest')
})

it('keeps the desktop list keyboard-driven and lets it own Escape inside a drawer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const mount = document.createElement('div')
  document.body.append(mount)
  const root = createRoot(mount)
  dispose = () => {
    act(() => root.unmount())
    mount.remove()
  }
  const close = vi.fn()
  await act(async () =>
    root.render(
      <Drawer open onClose={close} title="Assessment">
        <Select aria-label="Source" defaultValue="audit">
          <option value="audit">Audit</option>
          <option value="other">Other</option>
        </Select>
      </Drawer>,
    ),
  )
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="Source"]')!
  const press = (key: string) =>
    act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

  await press('ArrowDown') // opens on the current value
  await press('ArrowDown')
  await press('ArrowDown') // the last row does not wrap to the first
  await press('Enter')
  expect(document.querySelector('select')!.value).toBe('other')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')

  await press('Enter')
  await press('Escape')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(close).not.toHaveBeenCalled()
  await press('Escape')
  expect(close).toHaveBeenCalledOnce()
})
