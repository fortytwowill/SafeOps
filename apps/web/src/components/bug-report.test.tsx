// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BUG_REPORT_MAX_SCREENSHOT_BYTES } from '@/lib/bug-report-limits'

const state = vi.hoisted(() => ({ setOpen: vi.fn(), success: vi.fn() }))
vi.mock('next/navigation', () => ({ usePathname: () => '/incidents/new' }))
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
vi.mock('@/lib/toast', () => ({ toast: { success: state.success } }))
vi.mock('./mobile-nav', () => ({ useMobileNav: () => ({ open: false, setOpen: state.setOpen }) }))
import { BugReportFooter, BugReportMenuItem } from './bug-report'

let root: Root | undefined
let container: HTMLDivElement | undefined

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  container?.remove()
  vi.unstubAllGlobals()
  state.setOpen.mockReset()
  state.success.mockReset()
})

function reportButton(): HTMLButtonElement {
  const button = [...container!.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent === 'reportBug',
  )
  if (!button) throw new Error('Report a bug button is missing')
  return button
}

function dialog(): HTMLElement | null {
  return container!.querySelector<HTMLElement>('[role=dialog]')
}

function alertText(): string | null {
  return container!.querySelector('[role=alert]')?.textContent ?? null
}

async function renderEntryPoints() {
  await act(async () =>
    root!.render(
      <>
        <BugReportFooter />
        <BugReportMenuItem />
      </>,
    ),
  )
}

async function openDialog() {
  await renderEntryPoints()
  await act(async () => reportButton().click())
}

function typeDescription(text: string) {
  const textarea = container!.querySelector('textarea')!
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(textarea, text)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
}

function chooseFile(file: File) {
  const input = container!.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

async function submit() {
  await act(async () => container!.querySelector('form')!.requestSubmit())
}

function sentBody(fetchMock: { mock: { calls: unknown[][] } }): FormData {
  return (fetchMock.mock.calls[0]![1] as RequestInit).body as FormData
}

it('opens from the drawer row, sends the report and closes', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }))
  vi.stubGlobal('fetch', fetchMock)
  await openDialog()

  expect(state.setOpen).toHaveBeenCalledWith(false)
  expect(dialog()).not.toBeNull()

  typeDescription('Save button does nothing')
  await submit()

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/bug-reports',
    expect.objectContaining({ method: 'POST' }),
  )
  const body = sentBody(fetchMock)
  expect(body.get('description')).toBe('Save button does nothing')
  expect(body.get('pathname')).toBe('/incidents/new')
  expect(state.success).toHaveBeenCalledWith('sent')
  expect(dialog()).toBeNull()
})

it('keeps a typed report when the backdrop is clicked', async () => {
  await openDialog()
  typeDescription('Long report I do not want to lose')
  await act(async () =>
    container!.querySelector<HTMLElement>('[role=dialog]')!.parentElement!.click(),
  )
  expect(dialog()).not.toBeNull()
  expect(container!.querySelector('textarea')!.value).toBe('Long report I do not want to lose')
})

it('rejects an oversized or wrong-type screenshot before any request', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }))
  vi.stubGlobal('fetch', fetchMock)
  await openDialog()
  typeDescription('Broken page')

  chooseFile(
    new File([new Uint8Array(BUG_REPORT_MAX_SCREENSHOT_BYTES + 1)], 'big.png', {
      type: 'image/png',
    }),
  )
  expect(alertText()).toBe('screenshotTooLarge')

  chooseFile(new File(['GIF89a'], 'anim.gif', { type: 'image/gif' }))
  expect(alertText()).toBe('screenshotType')

  await submit()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(sentBody(fetchMock).has('screenshot')).toBe(false)
})

it('shows the rate-limit message and keeps the typed text for a retry', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'rate_limited' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  )
  await openDialog()
  typeDescription('Still broken')
  await submit()

  expect(alertText()).toBe('rateLimited')
  expect(dialog()).not.toBeNull()
  expect(container!.querySelector('textarea')!.value).toBe('Still broken')
  expect(state.success).not.toHaveBeenCalled()
})
