import { afterEach, expect, it, vi } from 'vitest'
import { S3Client } from '@aws-sdk/client-s3'
import { abortMultipartUploads } from './index'
import { withManagedStorageLifecycleRules } from './lifecycle'

afterEach(() => vi.restoreAllMocks())

it('aborts every unfinished upload of one key and no other', async () => {
  const sent: [string, Record<string, unknown>][] = []
  vi.spyOn(S3Client.prototype, 'send').mockImplementation(async (command: unknown) => {
    const { constructor, input } = command as {
      constructor: { name: string }
      input: Record<string, unknown>
    }
    sent.push([constructor.name, input])
    if (constructor.name !== 'ListMultipartUploadsCommand') return {}
    return {
      Uploads: [
        { Key: 't/a/_pending/1', UploadId: 'one' },
        { Key: 't/a/_pending/1', UploadId: 'two' },
        { Key: 't/a/_pending/10', UploadId: 'other' },
      ],
    }
  })
  await abortMultipartUploads({ key: 't/a/_pending/1' })
  expect(sent[0]![1]).toMatchObject({ Prefix: 't/a/_pending/1' })
  expect(sent.slice(1).map(([name, input]) => [name, input.UploadId])).toEqual([
    ['AbortMultipartUploadCommand', 'one'],
    ['AbortMultipartUploadCommand', 'two'],
  ])
})

it('puts no abort action in a tag rule, which S3 refuses', () => {
  for (const rule of withManagedStorageLifecycleRules([]))
    expect(rule.AbortIncompleteMultipartUpload).toBeUndefined()
})
