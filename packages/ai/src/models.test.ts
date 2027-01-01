// @ts-expect-error This package compiles without Bun's types; `bun test` provides the module.
import { describe, expect, it, mock } from 'bun:test'

const requests: Array<{ url: string; headers: Headers }> = []
mock.module('@beaconhs/sync/egress', () => ({
  secureFetch: async (url: string, init: RequestInit) => {
    requests.push({ url: String(url), headers: new Headers(init.headers) })
    return new Response(
      JSON.stringify({
        models: [
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
      { headers: { 'content-type': 'application/json' } },
    )
  },
}))

// Dynamic import is required so the egress transport is mocked before models.ts loads it.
const { listModels } = await import('./models')

describe('listModels', () => {
  it('sends the Google API key in a header, never the URL', async () => {
    requests.length = 0
    const models = await listModels({ provider: 'google', apiKey: 'test-secret' })
    expect(models).toEqual([{ id: 'gemini-2.5-flash', label: undefined }])
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).not.toContain('test-secret')
    expect(requests[0]!.headers.get('x-goog-api-key')).toBe('test-secret')
  })
})
