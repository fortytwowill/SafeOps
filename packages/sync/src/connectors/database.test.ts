import { beforeEach, describe, expect, it, vi } from 'vitest'
import { databaseConnector } from './database'

const { connectDb } = vi.hoisted(() => ({ connectDb: vi.fn() }))
vi.mock('../db-drivers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db-drivers')>()),
  connectDb,
}))

describe('database connector cursor filtering', () => {
  beforeEach(() => {
    connectDb.mockResolvedValue({
      query: vi.fn().mockResolvedValue([]),
      close: vi.fn().mockResolvedValue(undefined),
    })
  })

  it('groups OR source filters before adding the incremental cursor', async () => {
    const ctx = {
      config: {
        dbKind: 'postgres',
        host: 'example.test',
        database: 'source',
        username: 'reader',
        mappings: {
          people: {
            table: 'people',
            where: 'status = 1 OR status = 2',
            cursorColumn: 'updated_at',
            columns: { firstName: 'first_name' },
          },
        },
      },
      secrets: { password: 'secret' },
      since: { 'people:people': '2025-01-01' },
      log: vi.fn(),
    } as never

    await databaseConnector.pull(ctx)

    expect(connectDb.mock.results[0]?.value).toBeDefined()
    const connection = await connectDb.mock.results[0]!.value
    expect(connection.query).toHaveBeenCalledWith(
      'SELECT * FROM "people" WHERE (status = 1 OR status = 2) AND "updated_at" > \'2025-01-01\'',
    )
  })
})
