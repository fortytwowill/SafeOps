# Move queues to the BullMQ PostgreSQL backend

Status: proposed. Not adopted; needs owner approval.

## Why

SafeOps runs BullMQ on Redis: 8 queues and 13 cron ticks on the legacy `repeat` API (`packages/jobs`, `apps/worker`). Redis also serves one fixed-window rate limiter and the readiness ping. Nothing else uses it. BullMQ 6 can store its state in PostgreSQL, which would remove one stateful service. PostgreSQL already holds the real source of truth (ledgers and outbox tables).

## Options

| Option                                         | Change size                                         | Risk                                               | Result                              |
| ---------------------------------------------- | --------------------------------------------------- | -------------------------------------------------- | ----------------------------------- |
| BullMQ 6 with the PostgreSQL backend           | Smallest: same `Queue`, `Worker`, `QueueEvents` API | Newest backend (BullMQ 6.9.0, released 2026-12-19) | recommended if the prototype passes |
| pg-boss                                        | Replaces every queue call                           | New API, new failure modes                         | rejected                            |
| A custom queue                                 | Largest                                             | New code in a safety system                        | rejected                            |
| Keep Redis, upgrade to BullMQ 6 Job Schedulers | Small                                               | Two stateful services stay                         | fallback                            |

## Prototype result

A throwaway package (`prototype/queue-bullmq-postgres`, [pull request 5](https://github.com/fortytwowill/beaconhs/pull/5), never merged) ran each check against real PostgreSQL 19.0 and Redis 7 on Bun 1.5.0 (vitest through `bun --bun`).

| Check              | Result                                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| migration          | pass: `runMigrations` twice, schema `bullmq` exists                                                                                     |
| retries            | pass: fails twice, completes on the third attempt                                                                                       |
| delay              | pass: a 2 s delay starts no earlier than 2 s                                                                                            |
| crash and restart  | pass: a worker process killed with SIGKILL mid-job; a second worker completed the job once (stalled-job recovery, `lockDuration` 1.5 s) |
| duplicate delivery | pass: same `jobId` twice gives one job and one row                                                                                      |
| concurrency        | pass: never more than 3 handlers at once                                                                                                |
| tenant context     | pass: `set_config('app.tenant_id', …, true)` inside the handler transaction, as a non-bypass role, reads only that tenant's rows        |
| retention          | pass: `removeOnComplete: { count: 10 }` leaves 10                                                                                       |
| schedulers         | pass: `upsertJobScheduler` twice gives one scheduler; it fires after a worker restart                                                   |
| wait for result    | pass: `QueueEvents` + `job.waitUntilFinished` returns the handler result                                                                |
| bulk               | pass: `addBulk` of 500 jobs completes                                                                                                   |
| connections        | recorded: a producer holds 2 idle pool connections, a worker 2; no `LISTEN` connection was seen on either                               |
| rate limit         | pass: `INSERT … ON CONFLICT … DO UPDATE` returns 1…100 for 100 parallel calls; an expired bucket restarts at 1                          |
| throughput         | recorded: 2,000 no-op jobs, concurrency 20: about 4,200 jobs/s on PostgreSQL, about 12,400 jobs/s on Redis (one run, local machine)     |

Every behaviour check passed, so the recommendation rule gives: **move to the PostgreSQL backend**. A leaked queue, worker or events object keeps its own connection pool; the first test run exhausted PostgreSQL's default 100 connections until the tests closed them. Production code must close what it opens (the on-demand PDF path creates a `QueueEvents` per request).

## Decision (proposed)

Adopt BullMQ 6 with the PostgreSQL backend and drop Redis after the work below. Not started.

## Adoption work

- BullMQ 6 removes `repeat`, `getRepeatableJobs` and `removeRepeatableByKey`. `packages/jobs/src/queues/scheduled.ts` (lines 207, 220, 233) must move to Job Schedulers (`upsertJobScheduler`).
- `ioredis` becomes an explicit dependency if anything else still needs it, or is dropped.
- The backend needs a direct PostgreSQL connection, not PgBouncer in transaction mode, in a new `QUEUE_DATABASE_URL`.
- `rate-limit.ts` and the readiness check in `health.ts` move to PostgreSQL (the prototype's `rate_limit_counters` upsert is the model).
- BullMQ's own documentation puts PostgreSQL throughput at about half to two thirds of Redis; the measured ratio here is about one third. SafeOps's queues carry reports, PDFs, mail and scans, not high-rate events.
- BullMQ 6.9.0 was less than a day old when tested. Pin and wait for a few patch releases before adopting.
