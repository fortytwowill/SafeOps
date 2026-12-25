import { describe, expect, it, vi } from 'vitest'
import { sealStoredTokens } from './sealed-tokens'

describe('sealing stored tokens', () => {
  it('writes nothing when the key cannot open what is already sealed', async () => {
    const execute = vi.fn(async () => [{ value: 'sealed:v1:bm9uY2U=.Y2lwaGVy' }])
    await expect(sealStoredTokens({ execute } as never)).rejects.toThrow('DATA_ENCRYPTION_KEY')
    expect(execute).toHaveBeenCalledOnce()
  })
})
