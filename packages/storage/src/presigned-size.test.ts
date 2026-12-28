import { describe, expect, it } from 'vitest'
import { multipartPartSize, presignMultipartPart, presignPut } from './index'

const signedHeaders = (url: string) =>
  new URL(url).searchParams.get('X-Amz-SignedHeaders')!.split(';')

describe('presigned upload size', () => {
  it('signs the reserved length, so storage refuses a larger body', async () => {
    const put = (sizeBytes: number) =>
      presignPut({ key: 'k', contentType: 'image/png', sizeBytes, uploadToken: 't' })
    expect(signedHeaders(await put(10))).toContain('content-length')

    const part = await presignMultipartPart({
      key: 'k',
      uploadId: 'u',
      partNumber: 1,
      sizeBytes: 10,
    })
    expect(signedHeaders(part)).toContain('content-length')
  })

  it('splits a file into full parts and a remainder', () => {
    const mib = 1024 * 1024
    expect([1, 2, 3].map((part) => multipartPartSize(130 * mib, part))).toEqual([
      64 * mib,
      64 * mib,
      2 * mib,
    ])
    expect(multipartPartSize(128 * mib, 2)).toBe(64 * mib)
  })
})
