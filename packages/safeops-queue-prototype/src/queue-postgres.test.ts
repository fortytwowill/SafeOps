// Prototype for ADR 0004: can BullMQ 6's PostgreSQL backend replace Redis for SafeOps?
// Real services only. Skipped unless QUEUE_PROTO_DATABASE_URL is set (see ../compose.yaml).
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Queue, QueueEvents, Worker, createPostgresBackend, runMigrations } from 'bullmq'
import { Redis } from 'ioredis'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const DATABASE_URL = process.env.QUEUE_PROTO_DATABASE_URL
const REDIS_URL = process.env.QUEUE_PROTO_REDIS_URL

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const queueName = (label: string) => `proto-${label}-${randomUUID().slice(0, 8)}`

async function until<T>(
  probe: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await sleep(50)
  }
}

describe.skipIf(!DATABASE_URL)('BullMQ PostgreSQL backend', () => {
  const url = DATABASE_URL!
  let admin: pg.Pool
  const closers: Array<() => Promise<unknown>> = []

  const queue = (name: string, opts: Record<string, unknown> = {}) => {
    const q = new Queue(name, { connection: url, ...opts }, createPostgresBackend)
    closers.push(() => q.close())
    return q
  }
  const worker = (
    name: string,
    handler: (job: { id?: string; data: unknown; attemptsMade: number }) => Promise<unknown>,
    opts: Record<string, unknown> = {},
  ) => {
    const w = new Worker(name, handler, { connection: url, ...opts }, createPostgresBackend)
    closers.push(() => w.close())
    return w
  }

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 4 })
    const client = await admin.connect()
    try {
      await runMigrations(client)
    } finally {
      client.release()
    }
  })

  // Every queue, worker and events object owns a pool plus a LISTEN connection, so close them per test.
  afterEach(async () => {
    while (closers.length > 0) await closers.pop()!().catch(() => undefined)
  })

  afterAll(async () => {
    await admin.end()
  })

  it('migration: runMigrations is idempotent and creates the bullmq schema', async () => {
    const client = await admin.connect()
    try {
      await runMigrations(client)
      await runMigrations(client)
    } finally {
      client.release()
    }
    const { rows } = await admin.query(
      "select count(*)::int as n from information_schema.schemata where schema_name = 'bullmq'",
    )
    expect(rows[0].n).toBe(1)
  })

  it('retries: a job failing twice with attempts 3 and backoff completes on the third try', async () => {
    const name = queueName('retry')
    const q = queue(name)
    const seen: number[] = []
    worker(name, async (job) => {
      seen.push(job.attemptsMade)
      if (job.attemptsMade < 2) throw new Error('boom')
      return 'ok'
    })
    const job = await q.add('t', {}, { attempts: 3, backoff: { type: 'fixed', delay: 100 } })
    await until(async () => ((await q.getJobCounts('completed')).completed ?? 0) === 1)
    expect(seen).toEqual([0, 1, 2])
    expect(await job.getState()).toBe('completed')
  })

  it('delay: a job with delay 2000 starts no earlier than 2 s', async () => {
    const name = queueName('delay')
    const q = queue(name)
    let startedAt = 0
    worker(name, async () => {
      startedAt = Date.now()
    })
    const addedAt = Date.now()
    await q.add('t', {}, { delay: 2000 })
    await until(() => startedAt > 0)
    expect(startedAt - addedAt).toBeGreaterThanOrEqual(1900)
  })

  it('crash and restart: a job whose worker was killed mid-job completes once on a second worker', async () => {
    const name = queueName('crash')
    const marker = `crash-${randomUUID()}`
    await admin.query('create table if not exists proto_done (marker text, worker text)')
    const q = queue(name)
    const child = spawn(
      'bun',
      [fileURLToPath(new URL('./crash-worker.ts', import.meta.url)), name, url],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    try {
      const started = new Promise<void>((resolve, reject) => {
        child.stdout.on('data', (chunk: Buffer) => {
          if (String(chunk).includes('JOB_STARTED')) resolve()
        })
        child.on('exit', () => reject(new Error('child exited before the job started')))
      })
      await q.add('t', { marker })
      await started
      child.kill('SIGKILL')
    } finally {
      child.kill('SIGKILL')
    }
    worker(
      name,
      async (job) => {
        await admin.query('insert into proto_done values ($1, $2)', [
          (job.data as { marker: string }).marker,
          'second',
        ])
      },
      { lockDuration: 1500, stalledInterval: 1000, maxStalledCount: 2 },
    )
    await until(async () => {
      const { rows } = await admin.query('select 1 from proto_done where marker = $1', [marker])
      return rows.length > 0
    }, 45_000)
    await sleep(2500)
    const { rows } = await admin.query(
      'select count(*)::int as n from proto_done where marker = $1',
      [marker],
    )
    expect(rows[0].n).toBe(1)
  }, 60_000)

  it('duplicate delivery: the same jobId added twice yields one job and an idempotent handler writes one row', async () => {
    const name = queueName('dup')
    const q = queue(name)
    const key = randomUUID()
    await admin.query('create table if not exists proto_idem (k text primary key, n int)')
    worker(name, async (job) => {
      await admin.query(
        'insert into proto_idem values ($1, 1) on conflict (k) do update set n = proto_idem.n + 0',
        [(job.data as { k: string }).k],
      )
    })
    await q.add('t', { k: key }, { jobId: key })
    await q.add('t', { k: key }, { jobId: key })
    await until(async () => ((await q.getJobCounts('completed')).completed ?? 0) >= 1)
    await sleep(500)
    expect((await q.getJobCounts('completed')).completed ?? 0).toBe(1)
    const { rows } = await admin.query('select count(*)::int as n from proto_idem where k = $1', [
      key,
    ])
    expect(rows[0].n).toBe(1)
  })

  it('concurrency: with concurrency 3 at most 3 handlers run at once', async () => {
    const name = queueName('conc')
    const q = queue(name)
    let active = 0
    let max = 0
    worker(
      name,
      async () => {
        active += 1
        max = Math.max(max, active)
        await sleep(200)
        active -= 1
      },
      { concurrency: 3 },
    )
    await q.addBulk(Array.from({ length: 12 }, (_, i) => ({ name: 't', data: { i } })))
    await until(async () => ((await q.getJobCounts('completed')).completed ?? 0) === 12)
    expect(max).toBe(3)
  })

  it('tenant context: a handler setting app.tenant_id inside its transaction sees only its tenant rows as a non-bypass role', async () => {
    const name = queueName('rls')
    const q = queue(name)
    const [a, b] = [randomUUID(), randomUUID()]
    await admin.query(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'proto_app') then create role proto_app nologin; end if;
      end $$;
      create table if not exists proto_notes (tenant_id uuid not null, body text not null);
      alter table proto_notes enable row level security;
      alter table proto_notes force row level security;
      drop policy if exists tenant_isolation on proto_notes;
      create policy tenant_isolation on proto_notes
        using (tenant_id = current_setting('app.tenant_id', true)::uuid);
      grant select, insert on proto_notes to proto_app;
    `)
    await admin.query('insert into proto_notes values ($1, $3), ($2, $4)', [
      a,
      b,
      'a-note',
      'b-note',
    ])
    const results = new Map<string, string[]>()
    worker(name, async (job) => {
      const tenant = (job.data as { tenant: string }).tenant
      const client = await admin.connect()
      try {
        await client.query('begin')
        await client.query('set local role proto_app')
        await client.query("select set_config('app.tenant_id', $1, true)", [tenant])
        const { rows } = await client.query('select body from proto_notes')
        await client.query('commit')
        results.set(
          tenant,
          rows.map((r: { body: string }) => r.body),
        )
      } finally {
        client.release()
      }
    })
    await q.add('t', { tenant: a })
    await q.add('t', { tenant: b })
    await until(() => results.size === 2)
    expect(results.get(a)).toEqual(['a-note'])
    expect(results.get(b)).toEqual(['b-note'])
  })

  it('retention: removeOnComplete count 10 keeps 10 completed jobs', async () => {
    const name = queueName('keep')
    const q = queue(name)
    let done = 0
    worker(name, async () => {
      done += 1
    })
    for (let i = 0; i < 25; i += 1) await q.add('t', { i }, { removeOnComplete: { count: 10 } })
    await until(() => done === 25)
    await sleep(500)
    expect((await q.getJobCounts('completed')).completed ?? 0).toBe(10)
  })

  it('schedulers: upsertJobScheduler twice yields one scheduler and it fires after a worker restart', async () => {
    const name = queueName('sched')
    const q = queue(name)
    await q.upsertJobScheduler('tick', { every: 500 }, { name: 'tick', data: {} })
    await q.upsertJobScheduler('tick', { every: 500 }, { name: 'tick', data: {} })
    expect((await q.getJobSchedulers()).length).toBe(1)
    let fired = 0
    const first = worker(name, async () => {
      fired += 1
    })
    await until(() => fired >= 1)
    await first.close()
    const before = fired
    worker(name, async () => {
      fired += 1
    })
    await until(() => fired >= before + 1, 15_000)
  })

  it('wait for result: QueueEvents + waitUntilFinished returns the handler result', async () => {
    const name = queueName('wait')
    const q = queue(name)
    worker(name, async (job) => ({ echoed: (job.data as { x: number }).x }))
    const events = new QueueEvents(name, { connection: url }, createPostgresBackend)
    closers.push(() => events.close())
    await events.waitUntilReady()
    const job = await q.add('t', { x: 42 })
    expect(await job.waitUntilFinished(events, 15_000)).toEqual({ echoed: 42 })
  })

  it('bulk: addBulk of 500 jobs completes', async () => {
    const name = queueName('bulk')
    const q = queue(name)
    let done = 0
    worker(
      name,
      async () => {
        done += 1
      },
      { concurrency: 10 },
    )
    await q.addBulk(Array.from({ length: 500 }, (_, i) => ({ name: 't', data: { i } })))
    await until(() => done === 500, 60_000)
    expect(done).toBe(500)
  }, 90_000)

  it('connections: records server connections held by one producer and one worker', async () => {
    const byApp = async () => {
      const { rows } = await admin.query(
        `select application_name as app, count(*)::int as n,
                count(*) filter (where query ilike 'listen%')::int as listening
         from pg_stat_activity where datname = current_database() and application_name like 'proto-%'
         group by 1`,
      )
      return Object.fromEntries(rows.map((r) => [r.app, r])) as Record<
        string,
        { n: number; listening: number } | undefined
      >
    }
    const name = queueName('conns')
    const producer = new Queue(
      name,
      { connection: { connectionString: url, application_name: 'proto-producer' } },
      createPostgresBackend,
    )
    await producer.add('t', {})
    await sleep(500)
    const afterProducer = await byApp()
    const w = new Worker(
      name,
      async () => undefined,
      { connection: { connectionString: url, application_name: 'proto-worker' } },
      createPostgresBackend,
    )
    await w.waitUntilReady()
    await sleep(1000)
    const afterWorker = await byApp()
    console.log(
      `[queue-proto] connections: producer=${afterProducer['proto-producer']?.n ?? 0} (listen=${afterProducer['proto-producer']?.listening ?? 0}) worker=${afterWorker['proto-worker']?.n ?? 0} (listen=${afterWorker['proto-worker']?.listening ?? 0})`,
    )
    await w.close()
    await producer.close()
    expect(afterProducer['proto-producer']?.n ?? 0).toBeGreaterThan(0)
    expect(afterWorker['proto-worker']?.n ?? 0).toBeGreaterThan(0)
  })

  it('rate limit: an INSERT … ON CONFLICT counter returns 1..100 for 100 parallel calls and restarts an expired bucket', async () => {
    await admin.query(`create table if not exists rate_limit_counters (
      key text not null, bucket bigint not null, count int not null, expires_at timestamptz not null,
      primary key (key, bucket))`)
    const hit = async (key: string, bucket: number, ttlSeconds: number) => {
      const { rows } = await admin.query(
        `insert into rate_limit_counters (key, bucket, count, expires_at)
         values ($1, $2, 1, now() + make_interval(secs => $3))
         on conflict (key, bucket) do update set
           count = case when rate_limit_counters.expires_at <= now() then 1 else rate_limit_counters.count + 1 end,
           expires_at = case when rate_limit_counters.expires_at <= now() then excluded.expires_at else rate_limit_counters.expires_at end
         returning count`,
        [key, bucket, ttlSeconds],
      )
      return rows[0].count as number
    }
    const key = `k-${randomUUID()}`
    const counts = await Promise.all(Array.from({ length: 100 }, () => hit(key, 1, 60)))
    expect([...counts].sort((x, y) => x - y)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
    const expired = `k-${randomUUID()}`
    await admin.query(
      "insert into rate_limit_counters values ($1, 1, 57, now() - interval '1 second')",
      [expired],
    )
    expect(await hit(expired, 1, 60)).toBe(1)
  })

  it('throughput: 2,000 no-op jobs on PostgreSQL and on Redis (recorded, not asserted)', async () => {
    const run = async (backend: 'pg' | 'redis') => {
      const name = queueName(`tp-${backend}`)
      const connection =
        backend === 'pg' ? url : new Redis(REDIS_URL!, { maxRetriesPerRequest: null })
      const factory = backend === 'pg' ? [createPostgresBackend] : []
      const q = new Queue(name, { connection } as never, ...(factory as []))
      let done = 0
      const w = new Worker(
        name,
        async () => {
          done += 1
        },
        { connection, concurrency: 20 } as never,
        ...(factory as []),
      )
      const start = Date.now()
      for (let offset = 0; offset < 2000; offset += 500) {
        await q.addBulk(
          Array.from({ length: 500 }, (_, i) => ({ name: 't', data: { i: offset + i } })),
        )
      }
      await until(() => done === 2000, 120_000)
      const seconds = (Date.now() - start) / 1000
      await w.close()
      await q.close()
      if (typeof connection !== 'string') connection.disconnect()
      return 2000 / seconds
    }
    const pgRate = await run('pg')
    const redisRate = REDIS_URL ? await run('redis') : Number.NaN
    console.log(
      `[queue-proto] throughput: postgres=${pgRate.toFixed(0)} jobs/s redis=${redisRate.toFixed(0)} jobs/s`,
    )
    expect(pgRate).toBeGreaterThan(0)
  }, 300_000)
})
