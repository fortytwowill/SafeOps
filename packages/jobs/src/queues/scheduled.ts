import { Queue, type JobsOptions } from 'bullmq'
import { getConnection } from '../connection'
import { assertUuid } from '../validation'

// Generic "tick" queue for scheduled work that fires on a cron. The
// scheduler process registers repeatable jobs; worker process consumes them.

export type ScheduledTick =
  | { kind: 'form_session_overdue_scan' }
  | { kind: 'report_schedule_scan' }
  | { kind: 'compliance_scan' }
  | { kind: 'escalation_scan' }
  | { kind: 'digest_scan' }
  | { kind: 'scheduled_flow_scan' }
  | { kind: 'training_class_reminder_scan' }
  | { kind: 'sync_scan' }
  | {
      kind: 'sync_run'
      tenantId: string
      connectionId: string
      trigger: 'scheduled' | 'manual' | 'preview'
    }
  | { kind: 'db_maintenance'; trigger?: 'scheduled' | 'manual' }
  | { kind: 'domain_event_outbox_scan' }
  | { kind: 'storage_object_deletion_scan' }
  | { kind: 'office_render_reconcile' }
  | { kind: 'brief_schedule_scan' }

let scheduledQueue: Queue<ScheduledTick> | undefined

const SCHEDULED_KINDS = new Set<ScheduledTick['kind']>([
  'form_session_overdue_scan',
  'report_schedule_scan',
  'compliance_scan',
  'escalation_scan',
  'digest_scan',
  'scheduled_flow_scan',
  'training_class_reminder_scan',
  'sync_scan',
  'sync_run',
  'db_maintenance',
  'domain_event_outbox_scan',
  'storage_object_deletion_scan',
  'office_render_reconcile',
  'brief_schedule_scan',
])

export function assertScheduledTick(data: ScheduledTick): void {
  if (!data || typeof data !== 'object' || !SCHEDULED_KINDS.has(data.kind)) {
    throw new Error('Scheduled job kind is invalid.')
  }
  if (data.kind === 'sync_run') {
    assertUuid(data.tenantId, 'Sync tenantId')
    assertUuid(data.connectionId, 'Sync connectionId')
    if (!['scheduled', 'manual', 'preview'].includes(data.trigger)) {
      throw new Error('Sync trigger is invalid.')
    }
  } else if (data.kind === 'db_maintenance') {
    if (data.trigger !== undefined && data.trigger !== 'scheduled' && data.trigger !== 'manual') {
      throw new Error('Database maintenance trigger is invalid.')
    }
  }
}

function getScheduledQueue(): Queue<ScheduledTick> {
  scheduledQueue ??= new Queue<ScheduledTick>('scheduled', {
    connection: getConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: { age: 24 * 3600 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  })
  return scheduledQueue
}

function omitJobId(options?: JobsOptions): JobsOptions {
  if (!options) return {}
  const normalized = { ...options }
  delete normalized.jobId
  return normalized
}

export async function enqueueScheduled(name: string, data: ScheduledTick, options?: JobsOptions) {
  if (!name || name.length > 100) throw new Error('Scheduled job name is invalid.')
  assertScheduledTick(data)
  const normalizedOptions =
    data.kind === 'sync_run'
      ? {
          ...options,
          // A manual click and the cadence scanner share this identity. Only
          // one run per connection may be queued or active, otherwise cursor
          // updates can race and move the connection backwards.
          jobId: `sync-run|${data.tenantId}|${data.connectionId}`,
          removeOnComplete: true,
          removeOnFail: true,
        }
      : data.kind === 'db_maintenance'
        ? {
            ...omitJobId(options),
            // A repeat occurrence and a platform "run now" click must never
            // execute retention deletes/ANALYZE concurrently.
            deduplication: { id: 'db-maintenance' },
          }
        : options
  return getScheduledQueue().add(name, data, normalizedOptions)
}

/**
 * Queue a run someone asked for. A connection holds one job at a time and BullMQ
 * silently ignores a second one, so read the job back to tell whether it is ours.
 */
export async function enqueueRequestedSync(
  data: Omit<Extract<ScheduledTick, { kind: 'sync_run' }>, 'kind'>,
): Promise<boolean> {
  const job = await enqueueScheduled('sync_run', { kind: 'sync_run', ...data })
  const stored = await getScheduledQueue().getJob(job.id!)
  // Already gone: the worker took it and finished.
  return (
    !stored ||
    (stored.timestamp === job.timestamp &&
      stored.data.kind === 'sync_run' &&
      stored.data.trigger === data.trigger)
  )
}

const SCHEDULES: Array<{
  name: string
  data: ScheduledTick
  pattern: string
  schedulerId: string
}> = [
  {
    name: 'tick:training_class_reminders',
    data: { kind: 'training_class_reminder_scan' },
    pattern: '*/5 * * * *',
    schedulerId: 'tick-training-class-reminders',
  },
  {
    name: 'tick:form_session',
    data: { kind: 'form_session_overdue_scan' },
    pattern: '* * * * *',
    schedulerId: 'tick-form-session-overdue',
  },
  {
    name: 'tick:reports',
    data: { kind: 'report_schedule_scan' },
    pattern: '*/5 * * * *',
    schedulerId: 'tick-reports',
  },
  {
    name: 'tick:compliance_scan',
    data: { kind: 'compliance_scan' },
    pattern: '* * * * *',
    schedulerId: 'tick-compliance-scan',
  },
  {
    name: 'tick:escalation',
    data: { kind: 'escalation_scan' },
    pattern: '30 6 * * *',
    schedulerId: 'tick-escalation',
  },
  {
    name: 'tick:digest',
    data: { kind: 'digest_scan' },
    pattern: '5 * * * *',
    schedulerId: 'tick-digest',
  },
  {
    name: 'tick:scheduled_flow',
    data: { kind: 'scheduled_flow_scan' },
    pattern: '* * * * *',
    schedulerId: 'tick-scheduled-flow',
  },
  {
    name: 'tick:sync_scan',
    data: { kind: 'sync_scan' },
    pattern: '* * * * *',
    schedulerId: 'tick-sync-scan',
  },
  {
    name: 'tick:db_maintenance',
    data: { kind: 'db_maintenance', trigger: 'scheduled' },
    pattern: '30 3 * * *',
    schedulerId: 'tick-db-maintenance',
  },
  {
    name: 'tick:domain_event_outbox',
    data: { kind: 'domain_event_outbox_scan' },
    pattern: '* * * * *',
    schedulerId: 'tick-domain-event-outbox',
  },
  {
    name: 'tick:storage_object_deletion',
    data: { kind: 'storage_object_deletion_scan' },
    pattern: '* * * * *',
    schedulerId: 'tick-storage-object-deletion',
  },
  {
    name: 'tick:office_render_reconcile',
    data: { kind: 'office_render_reconcile' },
    pattern: '*/5 * * * *',
    schedulerId: 'tick-office-render-reconcile',
  },
  {
    name: 'tick:briefs',
    data: { kind: 'brief_schedule_scan' },
    pattern: '* * * * *',
    schedulerId: 'tick-briefs',
  },
]

async function removeUnconfiguredSchedules() {
  const scheduledQueue = getScheduledQueue()
  const schedulers = await scheduledQueue.getJobSchedulers()
  const configured = new Set(SCHEDULES.map((expected) => expected.schedulerId))

  // Keep Redis pressure bounded even if a previous deployment accumulated
  // stale scheduler definitions. Name or pattern changes need no cleanup:
  // upsertJobScheduler below replaces them in place.
  for (const scheduler of schedulers) {
    if (!configured.has(scheduler.key)) await scheduledQueue.removeJobScheduler(scheduler.key)
  }
}

export async function registerSchedules() {
  // Reconcile Redis to this exact registry. BullMQ 6 removed legacy repeatable
  // jobs; Job Schedulers are keyed by `schedulerId`, so a renamed or retimed
  // schedule replaces its old definition instead of leaving a shadow timer.
  await removeUnconfiguredSchedules()
  const scheduledQueue = getScheduledQueue()
  for (const schedule of SCHEDULES) {
    assertScheduledTick(schedule.data)
    await scheduledQueue.upsertJobScheduler(
      schedule.schedulerId,
      { pattern: schedule.pattern },
      { name: schedule.name, data: schedule.data },
    )
  }
}
