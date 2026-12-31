# Backend how-to

Read [AGENTS.md](../AGENTS.md) first. It holds the engineering rules. This file
only records how the current code is wired, so you can change it without
guessing. Tables, isolation and roles are in
[the backend schema](planning/BACKEND-SCHEMA.md); the stack and its reasons are in
[the technical requirements](planning/TRD.md). Paths are from the repository root.

## Request context and `ctx.db`

`getRequestContext()` in `apps/web/src/lib/auth.ts` is memoized per request with
React `cache()`. It reads the Better Auth session, the `bhs-active-tenant` and
`bhs-active-role` cookies, then does a bootstrap read across tenants through
`withSuperAdmin(db, …)` on the bypass-RLS connection. Regular users get the
union of their active role permissions and scopes, with per-user grants and
denies applied; a role cookie narrows that union to one role. Super-admins get
permission `'*'` but still receive a tenant-bound context. `makeTenantContext()`
lives in `packages/tenant/src/index.ts`; its `db` helper is
`withTenant(baseDb, args.tenantId, fn)`.

`requireRequestContext()` in `apps/web/src/lib/auth.ts` redirects when there is
no context. `requireExportContext()` adds `admin.data.export` and refuses while
impersonating. The returned `RequestContext` carries `tenantId`, `userId`,
`membership`, `personId`, `timezone`, `locale`, `defaultLocale`, `enabledLocales`,
`permissions`, `scopes`, `isSuperAdmin` and `db`.

`ctx.db(fn)` opens a transaction and runs
`SELECT set_config('app.tenant_id', <tenantId>, true)` before your callback, so
Postgres RLS sees the tenant. Use it for every tenant read and write. Use the
root `db` only with `withSuperAdmin`, `withTenant` or an intentional RLS-setting
transaction. Example copied from `apps/web/src/app/(app)/incidents/_start.ts`:

```ts
const row = await ctx.db(async (tx) => {
  const reference = await nextReference(tx, ctx.tenantId, 'incident')
  const created = await tx
    .insert(incidents)
    .values({
      tenantId: ctx.tenantId,
      reference,
      type,
      severity,
      status: 'reported',
      isDraft: true,
      title,
      description,
      occurredAt,
      siteOrgUnitId,
      location,
      weather,
      immediateActionTaken,
      reportedByTenantUserId: ctx.membership?.id ?? null,
    })
    .returning()
  const incident = created[0]
  if (!incident) throw new Error('Incident could not be created.')
  await recordAuditInTransaction(tx, ctx, {
    entityType: 'incident',
    entityId: incident.id,
    action: 'create',
    summary: `Started ${incident.reference}`,
    after: { reference: incident.reference, type, severity, occurredAt },
  })
  await recordIncidentCreated(tx, ctx, incident)
  return incident
})
```

## RLS and `TENANT_SCOPED_TABLES`

`packages/db/src/rls.ts` defines both scope helpers. `withTenant` sets the
`app.tenant_id` GUC inside a transaction. `withSuperAdmin` ignores the handle
passed to it and always uses `superDb`, the dedicated `beaconhs_super` login
with the BYPASSRLS role attribute. The policy uses
`nullif(current_setting('app.tenant_id', true), '')::uuid`; the `nullif` keeps a
stale empty GUC from throwing a UUID cast error on a pooled connection. Every
policy is installed with `ENABLE` plus `FORCE ROW LEVEL SECURITY` and
`DROP POLICY IF EXISTS`, so reinstallation is idempotent. `report_definitions`
has separate global-read and tenant-write policies.

`TENANT_SCOPED_TABLES` in the same file is the list the migration runner walks.
Better Auth tables (`user`, `session`, `account`, `verification`) are global and
are not in it.

To add a tenant table:

1. Define it in `packages/db/src/schema` (see `packages/db/src/schema/incidents.ts`)
   with `id()`, `...timestamps` and, where needed, `...softDelete` from
   `packages/db/src/schema/_helpers.ts`. Add `tenant_id` as a non-null UUID
   referencing `tenants.id` with `onDelete: 'cascade'`, and a `(tenant_id, id)`
   unique index.
2. Export the table from `packages/db/src/schema/index.ts`.
3. Run `bun run db:generate` to write SQL into `packages/db/drizzle`.
4. Add the table name to `TENANT_SCOPED_TABLES`.
5. Run `bun run db:migrate`; it applies migrations and then installs RLS over
   the full list in one transaction.
6. On this fork, number a new migration after upstream's highest number and
   renumber it if the merge conflicts. See [UPSTREAM-SYNC.md](UPSTREAM-SYNC.md).

Never bypass RLS to make a query work. Fix the context, schema or policy.

## Permissions

Permission keys are strings such as `incidents.create` and `incidents.read.all`.
The built-in catalogue is `PERMISSION_CATALOGUE` in
`packages/db/src/schema/iam.ts`; `BUILTIN_ROLES` in the same file assigns sets of
those keys. The admin role picker reads the catalogue. `assertCan(ctx, perm)`
lives in `packages/tenant/src/index.ts` and throws `ForbiddenError` when
`can(ctx, perm)` is false. `can()` grants super-admins, exact matches, tier
covers (`read.all` covers `read.site` and `read.self`) and wildcard grants such
as `incidents.*`. Call `assertCan` in each mutation before writing; see
`apps/web/src/app/(app)/incidents/_start.ts`.

A module's `permission` in `apps/web/src/lib/module-admin/registry.ts` is never a
read permission. When a built-in role gains a permission, `convergeRolePermissions`
(`packages/db/src/role-permissions.ts`) adds it to that role in every tenant on the
next migration. It never gives back a permission that an administrator removed from the
role (`roles.removed_permissions`). Custom roles are left alone; list the ones a tenant may want to
review with this read-only script, run from `packages/db`:

```bash
bun --env-file=../../.env src/scripts/list-custom-roles.ts incidents.read.all incidents.manage
```

## Audit

`recordAudit(ctx, evt)` and `recordAuditInTransaction(tx, ctx, evt)` live in
`apps/web/src/lib/audit.ts`. The transaction form keeps the business write and
its audit row in one commit; prefer it for safety-critical mutations. When the
client names a child row and its parent record, filter the write on both ids:
authorizing the parent says nothing about the row, and RLS only separates
tenants (`apps/web/src/app/(app)/incidents/[id]/_mutations.ts`). The event
carries `entityType`, `entityId`, `action`, `summary`, `before`, `after`,
`metadata` and an optional `dedupKey`. Attribution includes API-key actors and
impersonated sessions; the real admin is stamped into metadata during
impersonation. `AuditAction` is defined in `packages/audit/src/index.ts`, where
`audit(db, evt)` writes to the `auditLog` table. `diff()` in that package builds
`before`/`after` changes. The runtime database role can only add and read audit
rows; retention removes old ones as the maintenance role. Exports are audited too; CSV/PDF routes should call
`requireExportContext()`.

## Migrations

Schema files live in `packages/db/src/schema` and are re-exported from
`index.ts`. Generated SQL lives in `packages/db/drizzle` plus its `meta`
journal. Root commands are `bun run db:generate`, `bun run db:migrate`,
`bun run db:seed` and `bun run db:studio`; they forward to the matching scripts
in `packages/db/package.json`. `migrate` runs as
`bun --env-file=../../.env src/migrate.ts`.

`packages/db/src/migrate.ts` takes an advisory lock, checks schema ownership,
validates the `drizzle.__drizzle_migrations` ledger with
`packages/db/src/migration-state.ts`, runs Drizzle's `migrate()`, then applies
RLS, runtime grants, kiosk PIN checks, role convergence, planner statistics and
reporting views (all `security_invoker`, so row security is the reader's, not the
owner's). Rerunning it is safe: Drizzle skips recorded migrations and
the policy/view SQL uses `DROP … IF EXISTS`. CI runs the migration twice on
purpose. It needs `MIGRATION_DATABASE_URL`, `DATABASE_URL`,
`SUPERADMIN_DATABASE_URL` and `AUTH_DATABASE_URL`; each uses its own role.
Seed data is in `packages/db/src/seed.ts` and `packages/db/src/seed/*`.

Migrations run as the schema owner, which is `NOBYPASSRLS`, and tenant tables
use `FORCE ROW LEVEL SECURITY`. So an `UPDATE`, `DELETE` or `INSERT … SELECT`
over a tenant table sees no rows and succeeds without doing anything. A
migration that backfills data must lift row security for those tables in the
same transaction and force it again. Several older migrations do not: they are
harmless on an empty database, but an install upgraded with data keeps the old
values.

## Queues and the scheduler

`packages/jobs/src/queues/` defines the eight queue names. The producer helpers
are `getEmailQueue()` (`emails`), `getPdfQueue()` (`pdfs`), `getNotifyQueue()`
(`notifications`), `getScheduledQueue()` (`scheduled`), `getReportsQueue()`
(`reports`), `getOutboundQueue()` (`outbound`), `getPushQueue()` (`push`) and
the AI queue (`ai`). Connections come from `packages/jobs/src/connection.ts`
through `REDIS_URL`; `packages/jobs/src/config.ts` defaults to
`redis://localhost:6379` outside production.

`apps/worker/src/index.ts` starts one BullMQ `Worker` per queue: `emails`,
`pdfs`, `notifications`, `scheduled`, `reports`, `outbound`, `push`, `ai`.
Handlers are in `apps/worker/src/workers/`. `apps/worker/src/scheduler.ts` is a
one-shot process: it calls `registerSchedules()` from
`packages/jobs/src/queues/scheduled.ts`, then exits. That function removes
repeat jobs not in the registry and re-adds every configured schedule. The 13
cron ticks are:

| Name                            | Pattern       |
| ------------------------------- | ------------- |
| `tick:training_class_reminders` | `*/5 * * * *` |
| `tick:form_session`             | `* * * * *`   |
| `tick:reports`                  | `*/5 * * * *` |
| `tick:compliance_scan`          | `* * * * *`   |
| `tick:escalation`               | `30 6 * * *`  |
| `tick:digest`                   | `5 * * * *`   |
| `tick:scheduled_flow`           | `* * * * *`   |
| `tick:sync_scan`                | `* * * * *`   |
| `tick:db_maintenance`           | `30 3 * * *`  |
| `tick:domain_event_outbox`      | `* * * * *`   |
| `tick:storage_object_deletion`  | `* * * * *`   |
| `tick:office_render_reconcile`  | `*/5 * * * *` |
| `tick:briefs`                   | `* * * * *`   |

These use BullMQ Job Schedulers (`upsertJobScheduler`). Do not invent a queue name; add a
handler and a schedule through these modules. Jobs that touch tenant data must
set up the tenant/RLS context.

## Storage

`packages/storage` uses the AWS S3 SDK against Cloudflare R2 in production and
MinIO locally; only the endpoint changes. `packages/storage/src/index.ts`
exports `BUCKET`, `ensureBucket()`, `ensurePrivateBucketReady()`, presigned
upload/download helpers, multipart helpers, `getObject()`, `getObjectStream()`
and `deleteObject()`. Objects are private; access goes through authorized or
expiring URLs. The `R2_PRIVATE_BUCKET_CONFIRMED=true` guard is required for an
R2 endpoint after public access has been disabled. Deletions are durable:
`storage_object_deletion_outbox` rows are drained by the
`tick:storage_object_deletion` schedule, and `apps/worker/src/storage-init.ts`
is a separate container role that creates the bucket.

## Email and SMS

`packages/email-render/src/index.ts` is the single renderer: `renderEmail(spec,
values)` turns inline, template or design specs into `{ subject, html, text }`
for email jobs. Stored template HTML is sanitized at save time, and merge
values are escaped at render time.

Auth mail is the special case in `packages/auth/src/server.ts`. With
`NODE_ENV=development`, `sendAuthEmail()` calls `sendViaSmtp()` with a
`local-dev` SMTP transport aimed at Mailpit (`SMTP_HOST`, `SMTP_PORT`,
`SMTP_FROM`). With `NODE_ENV=production`, it enqueues an `emails` job via
`enqueueEmail()`; any other `NODE_ENV` throws. Other mail producers such as
`packages/events/src/index.ts` enqueue `emails` jobs directly. The worker
(`apps/worker/src/workers/email.ts`) records an `email_log` row per attempt,
avoids duplicate provider calls, and resolves the sender with
`apps/worker/src/lib/resolve-email-transport.ts`: platform mode plus optional
tenant config, via `resolveEffectiveTransport()` in
`packages/emails/src/transport.ts`. Modes `disabled`, `global_only` and
`tenant_optional` decide whether the platform provider, the tenant provider or
no provider is used. Providers live in `packages/emails/src/providers.ts` and
`packages/emails/src/transport.ts`. Mail holding a sign-in link never uses a
tenant provider, so a platform provider is required to deliver it.

SMS follows the same shape in `packages/sms`: `RawSmsConfig` is persisted per
platform or tenant with its secret sealed; `resolveEffectiveSmsTransport()` in
`packages/sms/src/transport.ts` applies the policy; `sendSmsVia()` performs the
network call. The `.env.example` file has no SMS credentials; configuration is
done in the app.

## PDF rendering

`packages/forms-pdf/src/util.ts` exports `getBrowser()`. It lazily starts one
shared Puppeteer browser and tries `PUPPETEER_EXECUTABLE_PATH` first, then the
pinned `/usr/local/bin/chrome-headless-shell`, then standard Chrome, Chromium
or Edge installs per OS. A configured path that does not exist fails fast.
The image installs a pinned Chrome-for-Testing shell (`HEADLESS_SHELL_VERSION`
in `Dockerfile`), symlinks it to `/usr/local/bin/chrome-headless-shell`, sets
`PUPPETEER_EXECUTABLE_PATH` and `PUPPETEER_SKIP_DOWNLOAD=true`, and installs the
shared libraries plus LibreOffice and poppler. The image workflow prints a PDF
from the worker to prove the path works.

The `web` and `worker` roles both render PDFs. `PDF_CHROMIUM_SANDBOX=1` starts
Chromium with its own sandbox; unset, empty or `0` passes `--no-sandbox` as
before, on every platform. `packages/forms-pdf/src/chromium-sandbox.ts` holds the
switch. With it on, a sandbox that cannot start fails the render with
instructions; there is no fallback. Containers also need
`docker/seccomp-chromium.json`: see "Chromium sandbox for PDFs" in
[the production runbook](PRODUCTION_RUNBOOK.md#chromium-sandbox-for-pdfs).

## Environment variables

Copy `.env.example` to `.env`. These are all 36 variables in that file. The
worker and database scripts load it with `--env-file`; shell exports win.

| Variable                       | Meaning                                                                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                     | Runtime mode; `development` enables direct Mailpit SMTP for auth mail.                                                        |
| `APP_URL`                      | Public base URL; fallback for worker-to-web calls.                                                                            |
| `INTERNAL_WEB_URL`             | Worker-to-web address for durable Flow commands.                                                                              |
| `DATABASE_URL`                 | Runtime DML connection with FORCE RLS.                                                                                        |
| `AUTH_DATABASE_URL`            | Better Auth connection (required): sessions, passwords, tokens.                                                               |
| `SUPERADMIN_DATABASE_URL`      | BYPASSRLS connection for cross-tenant work (required).                                                                        |
| `MIGRATION_DATABASE_URL`       | Direct migration login that can `SET ROLE` to the owner.                                                                      |
| `DATABASE_OWNER_ROLE`          | NOLOGIN owner of schema objects, default `beaconhs_owner`.                                                                    |
| `DATABASE_BACKUP_ROLE`         | Read-only backup role, default `beaconhs_backup`.                                                                             |
| `REDIS_URL`                    | Redis endpoint for BullMQ queues and the readiness ping.                                                                      |
| `BETTER_AUTH_SECRET`           | Signs sessions and seals stored secrets. Required outside tests. Generate with `openssl rand -base64 32`.                     |
| `DATA_ENCRYPTION_KEY`          | Seals stored secrets and peppers kiosk PINs. Empty means `BETTER_AUTH_SECRET`.                                                |
| `BETTER_AUTH_URL`              | Base URL for Better Auth callbacks.                                                                                           |
| `ATTACHMENT_CAPABILITY_SECRET` | HMAC key for private attachment URLs, 32 characters or more. Required outside tests.                                          |
| `TRUSTED_PROXY_HOPS`           | Reverse proxies of ours in front of the web app: `1` by default, `0` for none. Finds the client address for PIN limits.       |
| `R2_ENDPOINT`                  | S3 endpoint; MinIO locally, R2 in production.                                                                                 |
| `R2_ACCOUNT_ID`                | R2 account id; used to derive the default R2 endpoint.                                                                        |
| `R2_ACCESS_KEY_ID`             | S3 access key id.                                                                                                             |
| `R2_SECRET_ACCESS_KEY`         | S3 secret access key.                                                                                                         |
| `R2_BUCKET`                    | Bucket name.                                                                                                                  |
| `R2_PRIVATE_BUCKET_CONFIRMED`  | Must be `true` for R2 after public access is disabled.                                                                        |
| `COLLABORA_URL`                | Browser-reachable Collabora server for document and slide editing.                                                            |
| `COLLABORA_WOPI_URL`           | This app's URL as seen from Collabora for WOPI callbacks.                                                                     |
| `PUPPETEER_EXECUTABLE_PATH`    | Explicit Chromium-based binary for PDF rendering; empty means auto-detect.                                                    |
| `PDF_CHROMIUM_SANDBOX`         | `1` runs Chromium with its sandbox; empty or `0` (default) without. Containers need the seccomp profile first.                |
| `SMTP_HOST`                    | Local SMTP host used by development auth mail (Mailpit).                                                                      |
| `SMTP_PORT`                    | Local SMTP port, default local value 1025.                                                                                    |
| `SMTP_FROM`                    | From header for development auth mail.                                                                                        |
| `BUG_REPORT_EMAIL`             | Operator address for in-app bug reports, sent through the Platform email provider. Empty hides the Report a bug link.         |
| `VAPID_PUBLIC_KEY`             | Web Push VAPID public key.                                                                                                    |
| `VAPID_PRIVATE_KEY`            | Web Push VAPID private key.                                                                                                   |
| `VAPID_SUBJECT`                | Web Push VAPID subject: the operator's own `mailto:` or `https:` contact. Required with both keys; push stays off without it. |
| `SYNC_DATABASE_HOST_ALLOWLIST` | Comma-separated private `host` or `host:port` entries the SQL connector may reach.                                            |
| `SENTRY_DSN`                   | Sentry ingestion DSN.                                                                                                         |
| `SENTRY_ENVIRONMENT`           | Environment label sent to Sentry.                                                                                             |
| `TENANT_PLUGIN_INSTALLATIONS`  | JSON array of tenant-bound operator plugin modules.                                                                           |

## Local services and ports

`kiri compose --profile local-db up -d` starts PostgreSQL 19 (`postgres:19.0-alpine`,
volume `postgres19-data`), Redis 7, MinIO and Mailpit. Add
`--profile collabora` for the in-browser Word/PowerPoint editor. Default host
ports are 5433 (Postgres), 6380 (Redis), 9000 and 9001 (MinIO API and console),
1025 and 8025 (Mailpit SMTP and UI), and 9980 (Collabora). The first six are
overridable with `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`, `MINIO_HOST_PORT`,
`MINIO_CONSOLE_HOST_PORT`, `MAILPIT_SMTP_HOST_PORT` and
`MAILPIT_UI_HOST_PORT`. The app runs at `http://localhost:3000`.

## CI and image

`.github/workflows/ci.yml` runs on pushes and PRs to `main`. The `ci` job uses
PostgreSQL 19 and Redis services, provisions the owner, migrator, app,
super-admin and backup roles, then runs install, lockfile checks, format,
typecheck, lint, dead-code check, host-safeguard tests, the migration twice,
tests and build. `deploy-dev` is gated to the upstream repository and does not
run on this fork.

`.github/workflows/safeops-image.yml` builds `linux/amd64` and `linux/arm64`,
each on a runner of that CPU type, with the Docker build-push action and does
not push. It starts the local services,
migrates with the image, runs `storage-init`, `web`, `worker` and the one-shot
`scheduler`, checks `/api/health/ready`, checks the worker log for
`[worker] starting`, and prints a PDF from the worker.
It also prints one with `PDF_CHROMIUM_SANDBOX=1` and the seccomp profile, checks
that the renderer is sandboxed, and checks that the same run without the profile
fails with instructions.

`Dockerfile` stages are `bun` (Bun binary source), `base` (Node 24 plus Bun and
an ICU time-zone check), `builder` (install and `bun run build`), `worker-runtime`
(production install of the worker's TypeScript tree) and `runner` (runtime
libraries, pinned Chrome headless shell, built web output and worker tree).
`docker/entrypoint.sh` selects a role with `APP_ROLE`: `web`, `worker`,
`scheduler` or `storage-init`.

## Running on Bun

- The root Turbo-facing scripts (`build`, `dev`, `lint`, `typecheck`, `test`,
  `db:*`) use plain Bun. `format`, `format:check` and `deadcode:check` do call
  `bun --bun` for Prettier and knip. Do not add `bun --bun` to another root
  script: it replaces `node` for every child process.
- All Vitest package scripts use `bun --bun vitest run`. Node 24 remains for
  the pinned-Chrome installer, deployment scripts, image build/fallback runtime,
  rollback, and the paths in
  [ADR 0002](adr/0002-run-on-bun-with-documented-node-only-paths.md); see also
  [the migration evidence](archive/BUN-VITEST-MIGRATION.md).
- `bunfig.toml` sets `env = false`. Bun does not auto-load `.env`, so scripts
  such as `db:migrate`, `db:seed` and `dev` pass `--env-file`.
- Leave `NODE_ENV` unset or set it to `production` when running
  `bun run build`. A leaked `NODE_ENV=development` breaks the Next build with a
  `/_global-error` prerender error.
