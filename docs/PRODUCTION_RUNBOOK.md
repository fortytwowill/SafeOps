# Production operations runbook

This runbook is the minimum operating contract for a SafeOps environment. It
is intentionally separate from the historical implementation plan.

## Launch gates

Do not accept production traffic until all of these are true:

- `main` is protected and every required CI/security check is green.
- PostgreSQL uses TLS, continuous WAL archiving/PITR, encrypted off-host
  backups, and a restore drill from the same backup system.
- Redis has AOF persistence, protected storage, and restart/restore monitoring.
- The object bucket is private, versioned, encrypted, and covered by inventory
  and lifecycle policies.
- Runtime, migration, backup, and cross-tenant database credentials are
  separate. No long-running container receives migration or backup credentials.
- SafeOps web, worker, scheduler, and storage-init containers run as the
  unprivileged image user (UID/GID 1000), not root.
- Production secrets are unique, stored in the deploy secret manager, and have
  an owner and rotation procedure.
- Readiness checks prove the exact deployed Git SHA for web and worker services.
- Error monitoring is configured for web, client, worker, and scheduler runtimes;
  its alert route and a synthetic error have been verified.
- An operator has approved recovery targets. A practical baseline is an RPO of
  15 minutes and an RTO of 4 hours; tighten these if the business requires it.

## Database roles

Provision once as a PostgreSQL superuser:

```bash
# Read each value without echo. Passwords given as psql arguments show in the process list.
export PGHOST=<host> PGUSER=postgres
for name in PGPASSWORD BEACONHS_{APP,SUPER,AUTH,MIGRATOR,BACKUP}_PASSWORD; do
  read -rsp "$name: " "$name" && export "$name" && echo
done
psql -d postgres -f scripts/cluster/provision.sql
```

The resulting roles are deliberately non-interchangeable:

| Role                | Purpose                                 | Ownership        | RLS bypass | Normal writes                  |
| ------------------- | --------------------------------------- | ---------------- | ---------- | ------------------------------ |
| `beaconhs_owner`    | Own database/schema/application objects | Yes, NOLOGIN     | No         | Migration only via `SET ROLE`  |
| `beaconhs_migrator` | Direct, unpooled migration login        | Can assume owner | No         | DDL while owner role is active |
| `beaconhs_app`      | Tenant-scoped web/worker traffic        | No               | No         | DML only                       |
| `beaconhs_super`    | Intentional cross-tenant maintenance    | No               | Yes        | DML only                       |
| `beaconhs_auth`     | Better Auth: sessions and credentials   | No               | No         | DML on the auth tables only    |
| `beaconhs_backup`   | Logical backups                         | No               | Yes        | None; defaults read-only       |

`provision.sql` caps statements of `beaconhs_app` and `beaconhs_auth` at 120
seconds; re-run it on an existing installation for the cap to apply.

`beaconhs_auth` is the web app's `AUTH_DATABASE_URL`. An existing installation
re-runs `provision.sql` to create the role, adds the secret, and only then deploys:
migration and web startup both require it. Re-running the script before the deploy
leaves the running release's access alone; it takes it away only once the
migration has installed the auth policies. A transaction pooler needs the user in
its user list.

Use direct PostgreSQL port 5432 for `MIGRATION_DATABASE_URL`. Runtime URLs may
use a transaction-mode pooler. Never place `MIGRATION_DATABASE_URL` or
backup-role credentials in web, worker, or scheduler service environments.

## Database TLS

Nothing forces TLS. When the database or pooler is on another host, end
`DATABASE_URL`, `SUPERADMIN_DATABASE_URL`, `AUTH_DATABASE_URL` and
`MIGRATION_DATABASE_URL` with `?sslmode=verify-full`, adding
`&sslrootcert=/path/to/ca.pem` for a private CA (the file must exist in the web
and worker containers). Do not use `sslmode=require`: postgres.js then encrypts
without verifying the server, while the auth pool's driver verifies it, so a
self-signed certificate breaks sign-in only. A transaction pooler needs its own
client and server TLS settings. After the deploy, confirm with
`select usename, ssl from pg_stat_ssl join pg_stat_activity using (pid)`.

## Dev deployment secret contract

The reusable deployment validates required secret names before it builds an
image or touches the self-hosted runner. It checks presence, URL schemes,
minimum signing-secret lengths, separation of database roles and signing keys,
and rejects CR/LF in every value that crosses the line-oriented Dokploy
environment contract. For a Cloudflare R2 endpoint, it requires
`R2_PRIVATE_BUCKET_CONFIRMED=true`. That confirmation may only be set after an
operator has disabled and independently verified every R2 public development
URL and custom domain. Other S3-compatible endpoints do not need the manual
confirmation: the one-shot storage initializer removes the bucket policy and
proves that an unsigned canary read is denied before deployment is healthy.

Required GitHub Actions repository secrets:

```text
DEV_APP_URL
DEV_ATTACHMENT_CAPABILITY_SECRET
DEV_AUTH_DATABASE_URL
DEV_BETTER_AUTH_SECRET
DEV_DATABASE_URL
DEV_MIGRATION_DATABASE_URL
DEV_REDIS_URL
DEV_SUPERADMIN_DATABASE_URL
DOKPLOY_COMPOSE_ID
DOKPLOY_RESOLVE_IP
DOKPLOY_TOKEN
DOKPLOY_URL
R2_ACCESS_KEY_ID
R2_BUCKET
R2_ENDPOINT
R2_SECRET_ACCESS_KEY
VAPID_PRIVATE_KEY
VAPID_PUBLIC_KEY
VAPID_SUBJECT
```

`DEV_DATA_ENCRYPTION_KEY` is optional. Sealed secrets, kiosk PINs, printed badge
and certificate tokens and web push keys use it instead of `BETTER_AUTH_SECRET`.
The migration step seals stored tokens, so it needs the same value as web and
worker, and a database restore needs it too. Set it for the first time to the current value of
`DEV_BETTER_AUTH_SECRET`, deploy, and only then may the auth secret change (which
signs everyone out). Nothing is re-encrypted; a different value makes the sealed
data unreadable.

`R2_PRIVATE_BUCKET_CONFIRMED` is additionally required when `R2_ENDPOINT` is a
Cloudflare `r2.cloudflarestorage.com` endpoint. It is unused for the private dev
MinIO-compatible endpoint.

Production email providers are configured in **Platform email** and their
credentials are encrypted in PostgreSQL with a key derived from the runtime
`BETTER_AUTH_SECRET` (supplied by the `DEV_BETTER_AUTH_SECRET` GitHub secret in
the dev workflow). The private deployment runner verifies that the platform
provider is enabled, complete, and decryptable before it stops any writers. Do
not add provider API keys to the container environment. Before cutover, verify
the sender identity or domain with the selected provider, allow the deployment
egress addresses when the provider uses an IP allowlist, and send a test from
**Platform email** to an independently monitored mailbox. Custom SMTP must use
an externally resolvable public DNS hostname and a certificate that validates
for that hostname. SafeOps blocks private, local, reserved, and IP-literal
SMTP targets and requires verified implicit TLS or STARTTLS.

On-prem SQL integrations (inbound database sync and outbound SQL destinations)
stay public-DNS-only unless `SYNC_DATABASE_HOST_ALLOWLIST` names the exact
hosts that may resolve privately. Write entries as `host:port` to allow only the
database port; a bare host allows every port. Every workspace on the deployment
may use every entry. Set it per deployment; the compose default is empty. Those connections still require
TLS. An IP-literal host also needs a TLS certificate host name, and a private
or self-signed certificate needs its CA PEM pinned on the connection.

The deploy job uses its job-scoped `GITHUB_TOKEN` with `packages: read` only to
pre-pull the exact new digest into a temporary Docker configuration. It never
stores that short-lived token in Dokploy. Each compose update round-trips the
exact live `registryId` returned by Dokploy. Maintain and rotate the working
GHCR login in Dokploy itself; do not replace it with an Actions token, which
expires after the job.

`SENTRY_DSN` is warning-only for the dev deployment so a monitoring-provider
outage does not block schema recovery, but it remains mandatory before
production traffic is accepted. `GITHUB_TOKEN` remains scoped per job: package
write for image publication, package read plus repository read for the
deployment's exact-digest pull and stale-main guard.

All Dokploy API calls load `DOKPLOY_TOKEN` from a mode-`0600` temporary header
file. The helper removes that file on success, failure, or interruption and
never places the API key in curl's process arguments.

`DEV_DIRECT_DATABASE_URL`, `DOKPLOY_REGISTRY_ID`, and `R2_PUBLIC_URL` are
retired names and are not consumed by the workflow or containers. Remove stale
repository entries rather than reintroducing any of them.

## Persistent container logs

Application containers use Docker's `journald` logging driver with the stable
`beaconhs` tag. Logs remain available after the nightly container prune and
rolling deployments. Web, worker, scheduler and storage initialization share
this tag; `CONTAINER_NAME` identifies the service and task.

Before deploying onto any Swarm node, enable persistent host journal storage.
The production hosts use `/etc/systemd/journald.conf.d/60-beaconhs-retention.conf`:

```ini
[Journal]
Storage=persistent
Compress=yes
SystemMaxUse=2G
SystemKeepFree=2G
MaxRetentionSec=30day
MaxFileSec=1day
```

After installing the configuration, restart `systemd-journald` and run
`journalctl --flush`. This does not restart Docker or the application. Verify
that `/var/log/journal` exists and that `systemd-analyze cat-config
systemd/journald.conf` shows the effective settings. The 30-day limit is a
maximum: the disk and free-space bounds may expire older entries sooner. Check
actual retained coverage during incident review; do not promise missing logs
can be recovered.

Read application logs on each node, even when the old containers are gone:

```bash
sudo journalctl SYSLOG_IDENTIFIER=beaconhs --since '2026-10-16 00:00:00 UTC' -o cat
sudo journalctl SYSLOG_IDENTIFIER=beaconhs -o json
```

For running Swarm tasks, `docker service logs --since 1h <service>` still works.
For older removed tasks, use the host journal. Check all nodes and correlate
structured `requestId`, tenant/user IDs, release and timestamp with the audit
log. Restrict journal access to operations staff. Do not paste raw private logs
into public issues. Preserve original timestamps and use explicit time zones.

Verify retention without restarting the app: create one finite diagnostic
container using `--log-driver=journald --log-opt tag=beaconhs-retention-check`,
print a unique harmless marker, remove only that diagnostic container, and
confirm the marker remains in `journalctl SYSLOG_IDENTIFIER=beaconhs-retention-check`.

## PostgreSQL backup and recovery

### Required provider/cluster controls

Logical dumps are a second recovery layer, not PITR. Configure the PostgreSQL
host or backup sidecar to provide:

1. TLS with certificate verification for every non-local client.
2. Encrypted base backups at least daily.
3. Continuous WAL archiving with retention sufficient for the approved RPO.
4. An encrypted, off-host, immutable destination with retention alerts.
5. Backup success, age, size-drift, and restore-drill monitoring.

### Nightly logical backup

Install PostgreSQL 19 client tools and `age`, then set a public `age` recipient and a
signing key. Create the key once with
`ssh-keygen -t ed25519 -N '' -C beaconhs-backup -f backup-signing-key`. Keep the private
key on the backup host only, never in the backup storage, and give the `.pub` file to the
operator who runs restore drills:

```bash
export PGHOST=db.internal
export PGPORT=5432
export PGDATABASE=beaconhs
export PGUSER=beaconhs_backup
export PGPASSFILE=/secure/path/beaconhs-backup.pgpass
export PGSSLMODE=verify-full
export PGSSLROOTCERT=/secure/path/postgres-ca.pem
export BACKUP_AGE_RECIPIENT='age1...'
export BACKUP_SIGNING_KEY=/secure/path/backup-signing-key
scripts/cluster/backup.sh /secure/off-host-staging/beaconhs
```

The `.pgpass` file must be mode `0600` and owned by the backup operator. Using
libpq environment variables avoids placing the database password in a process
argument. The script also asks PostgreSQL to prove that the connected login is
the dedicated non-superuser, `BYPASSRLS`, default-read-only backup role before
it starts the dump.

The command uses a serializable, deferrable snapshot; writes a compressed
custom-format archive; parses the archive table of contents; encrypts it; and
writes SHA-256 and row/schema-count manifests; and signs the checksums. Upload the
resulting `.age`, `.sha256`, `.sha256.sig`, and `.manifest.tsv` files together. Without a
signing key the backup still completes, with a warning. Storage lifecycle policy owns
retention; the script never deletes old backups.

Plaintext is blocked by default. `BACKUP_ALLOW_PLAINTEXT=true` is only for a
short-lived local/dev drill on an encrypted workstation and the dump must be
deleted when the drill ends.

### Restore drill

Run on an isolated PostgreSQL 19 cluster (moving an existing 16 cluster: [`POSTGRES-UPGRADE.md`](POSTGRES-UPGRADE.md)) where the database roles have already
been provisioned. Never point this command at a production cluster.

```bash
export PGHOST=restore-db.internal
export PGPORT=5432
export PGUSER=postgres
export PGPASSWORD='...'
export PGDATABASE=postgres
export BACKUP_AGE_IDENTITY=/secure/path/backup-identity.txt
export BACKUP_SIGNER_PUBLIC_KEY=/secure/path/backup-signing-key.pub
scripts/cluster/restore-verify.sh /backups/beaconhs-YYYYMMDDTHHMMSSZ.dump.age
```

The drill verifies the signature and checksums before it opens the archive. Backups made
before signing was set up need `RESTORE_ALLOW_UNSIGNED=true`; use it only for a file whose
origin you know. The drill then restores atomically into a
uniquely named disposable database, checks table/view/RLS/policy/migration and
key row counts against the manifest, checks FK validation and object ownership,
then drops the database. `PGUSER` creates the database and a temporary login; the
archive itself is loaded and read by that login, which is not a superuser, because
SQL inside a dump runs during the restore. Set `KEEP_RESTORE_DB=true` only when an operator needs
to inspect the restored copy, and drop it manually afterward.

Record every drill date, archive timestamp, restore duration, and result in the
operations system. Run at least monthly and after PostgreSQL major-version or
backup-tool changes.

## Object storage

- The bucket must reject anonymous `GetObject` and list operations.
- Application reads use short-lived signed URLs; application uploads use
  single-use database reservations and verified pending-object promotion.
- Enable bucket encryption and versioning. The one-shot storage initializer
  idempotently installs one-day expiry rules for objects tagged
  `beaconhs-state=pending` (abandoned uploads) and
  `beaconhs-state=transient` (on-demand render hand-offs). Do not remove or
  broaden those two tag-scoped rules; durable attachments are intentionally
  untagged and are never selected by them.
- Run a daily referenced-key inventory. Alert on missing referenced objects and
  age unreferenced objects through a quarantine window before deletion.
- Back up or replicate irreplaceable objects to a separate account/region.
- Never reuse broad company-wide object credentials for SafeOps.

## Redis and job recovery

Redis holds BullMQ queued/delayed work and rate-limit state. PostgreSQL remains
the source of record, but losing Redis can lose an unprocessed notification or
render job.

- Enable AOF with `appendfsync everysec` and durable storage.
- Monitor persistence failures, memory pressure, evictions, replication, and
  queue age/failure counts.
- Back up Redis according to the approved queue-loss tolerance.
- After recovery, restart the scheduler to re-register repeatable jobs and
  reconcile durable pending/outbox records before declaring recovery complete.

Durable domain events retry transient failures indefinitely. Before repairing a
historical event, establish whether its email or automation should still run.
If delivery is no longer authorized, lock that tenant's pending outbox row and
set its status to `cancelled` in an audited transaction. Preserve its payload,
attempt count, last error, and delivery timestamps; do not mark it published.
Cancelled rows are excluded from worker claims, and the signed web handler
rejects them. Never cancel a live publishing lease without first resolving its
in-flight delivery. Account IDs are text; membership and person IDs are UUIDs.

## Error monitoring

SafeOps initializes Sentry only when `SENTRY_DSN` is non-empty. Set the same
DSN and an explicit `SENTRY_ENVIRONMENT` on web, worker, and scheduler. The web
image also receives that DSN at build time as `NEXT_PUBLIC_SENTRY_DSN` so client
render and navigation errors are captured. DSNs are public identifiers, but the
Sentry source-map auth token is not; never put an auth token in image build
arguments.

The SDK deliberately disables default PII collection and session replay. Do not
attach form values, job payloads, email bodies, document text, or capability
URLs to monitoring events. `packages/safeops-brand/src/monitoring.ts` removes SQL
parameters, email addresses, link tokens and console lines from every event. Alerts must cover new web errors, worker job
failures, scheduler registration failure, and a sudden absence of events. After
each environment is first configured, trigger a synthetic client error and a
synthetic server/worker error, verify release and environment tags, then remove
the synthetic path or job.

Web logs also emit structured `request_error` events with the framework route,
method, error classification, digest and release, even without a Sentry DSN.
Node `http_response` events record unfinished responses, HTTP 5xx responses and
responses taking at least three seconds. They contain a known module name,
method, status (null if headers were never sent), completion flag, incoming
request-abort flag, elapsed time and release. Query strings, headers, record IDs,
request bodies and arbitrary error messages are excluded. A closed response is
not automatically a failed application operation: inspect completion and timing
alongside the route error. Browser navigation and network interruptions can
close a render before it finishes.

The pinned Next.js compression patch makes `removeListener`/`off` remove drain
callbacks from the same Gzip stream where the middleware registered them. This
preserves compression and backpressure while allowing Node's one-shot listeners
to remove themselves. The streaming regression test must pass before changing
or removing the patch during a framework upgrade; do not raise listener limits
to hide a cleanup regression.

Email attachments are checked with a bounded linear base64 scan before queueing.
The per-file and aggregate decoded limit is 10 MiB. When recovering a failed PDF
email, inspect the retained job and delivery history first, then retry only the
reviewed job after fixing its cause. Confirm every intended recipient has a new
successful delivery; retain the original failed-attempt history. Do not replay
unrelated jobs or broadly resend a report to work around a partial delivery.

## Deployment and rollback

CI has two ways to deliver a tested commit from the same image. The `release` job
publishes a versioned artifact that the Kubernetes cluster pulls by itself; see
[BeaconHS on Kubernetes](../deploy/k8s/README.md). The `deploy` job updates Dokploy
and is described below. It runs only while the repository Actions variable
`ENABLE_DOKPLOY_DEPLOY` is `true`. Never let both serve the same database.

1. Back up and verify the schema/data before a destructive migration or private
   ETL refresh.
2. Run all local gates under the pinned Node and Bun versions:
   `format:check`, `typecheck`, `lint`, `test`, and `build`.
3. Push an atomic commit to protected `main`.
4. CI tests the real migration path twice, then calls the reusable deploy
   workflow. The build job publishes the commit-tagged image and captures the
   registry-returned `sha256` content digest; deployment uses only
   `IMAGE_NAME@sha256:...` from that point forward — the commit tag is never a
   deployment identity. Both the build and the deployment reject a run whose
   full SHA is no longer the current remote `main` tip. Never rerun a stale
   workflow attempt after `main` has advanced; dispatch the latest commit
   instead. Repository workflows retain read-only contents permission so they
   cannot advance `main` behind an in-flight release; CI enforces that
   invariant. No mutable `dev` image tag participates in deploys.
5. The deploy job (on the Dokploy runner) reads the compose target from
   `compose.one`, proving it is the local-server compose and round-tripping the
   existing registry identity so Dokploy's private-pull credentials survive the
   update. It pre-pulls the exact build digest with its job-scoped, read-only
   GHCR token, without mutating Dokploy's registry login.
6. Forward-only database migrations run from the runner before the redeploy,
   using the unpooled migrator login (which can `SET ROLE` to the NOLOGIN
   owner). Neither credential reaches the long-running deployment containers.
   The migration runner commits independent schema, RLS, grant,
   authorization-data, statistics, and reporting-view phases, so an unchanged
   Drizzle ledger is not rollback proof. The workflow never restores old
   writers after a migration failure: repair forward by rerunning the exact
   SHA, or restore the database explicitly. Never point the old image at a
   partially migrated database.
7. The job persists the compose file from `deploy/dokploy-dev.compose.yaml`
   plus the complete environment (new image digest, `APP_VERSION`, pinned
   Collabora digest, secrets) through `compose.update`, re-reads `compose.one`,
   and fails unless the persisted compose and environment match exactly — a
   2xx acknowledgement alone has been observed to be ambiguous. It then posts
   `compose.deploy` and waits (up to 10 minutes) for the external readiness
   endpoint to report `status=ready` at the exact new commit SHA, plus an HTML
   `200` from the login page, before declaring the deployment healthy.
8. Roll application code back by exact image digest only when the database
   change is backward-safe. Database migrations are forward-only; otherwise
   restore to a new database from the pre-change backup and perform an
   explicit cutover.

Web runs three replicas, spread across nodes labeled `beaconhs-web=true`.
Use a shared Server Actions encryption key and the commit deployment ID. Swarm
starts one replacement before stopping its predecessor, monitors health, and
rolls back on failure. Verify all three replicas have the expected image and
version; one successful readiness response alone does not prove convergence.
Private modules are read-only Swarm configs installed before migration; see
[Tenant extensions](TENANT_EXTENSIONS.md).

Rolling application updates require database changes compatible with both
versions during convergence. A release dropping columns or otherwise breaking
old writers still needs a maintenance window, a fresh verified backup, and a
writer fence. Set the repository Actions variable `REQUIRE_WRITER_FENCE=true`
for that release; the workflow persists zero writer replicas, stops web/worker/
scheduler, and waits before migration. Clear the variable after a successful
cutover. A migration failure keeps the fence in place. Three replicas alone cannot make destructive schema cutovers safe.
Never restore old writers after a partially committed migration; repair forward
or explicitly restore a verified database backup.

**The release with migrations 0112 and 0113 (auth login, sealed tokens) requires
`REQUIRE_WRITER_FENCE=true` and cannot be rolled back by deploying an older
image.** The workflow refuses to migrate beside a running web service without
`AUTH_DATABASE_URL` unless the fence is set. An older image on the migrated
database cannot sign anyone in, deletes a web push subscription each time it
tries to send to it, and prints badge and certificate QR codes that never
resolve. If the release fails after migrating, repair forward or restore the
backup taken before it; do not roll the image back.

When retiring an old hostname, configure `LEGACY_APP_HOST` in repository secrets.
The deployment renderer adds independent HTTP/HTTPS redirect routers on the new
web service, preserving path and query and using the new application origin.
Verify the redirects before disabling automatic deployment and stopping the old
Dokploy compose. Keep its database, volumes, and backups until retention expires.

One-time data backfills (`apps/web/scripts/backfill-*.ts`) are run manually
with `bun run --filter @beaconhs/web cutover:run <script>`; they are no longer
part of the deployment workflow.

The dev compose currently serves Collabora on the SafeOps app origin through
`/browser`, `/cool`, and `/hosting`. That topology is for the private dev
environment only: a compromised editor would share the app origin, cookies,
and browser storage. Before production traffic, give Collabora a dedicated
HTTPS origin with its own DNS/certificate and no parent-domain auth cookies;
set `COLLABORA_URL` to that origin while keeping `COLLABORA_WOPI_URL` on the app
origin. Keep that exact editor origin in `form-action`; `frame-src` also permits
HTTPS tenant-authored training embeds, which must remain sandboxed without form,
pop-up, or top-navigation privileges. Retain exact `event.origin` **and**
iframe-window source validation for every Collabora `postMessage`. Do not
approve the same-origin dev route set as a production exception.

Never disable a gate, edit a migration ledger, mark a failed migration as
applied, or point old code at a schema it does not understand.

## Private ETL cutover

The company-specific ETL package is intentionally ignored by Git. Its own
runbook and fingerprint/read-only guards remain authoritative. At minimum:

1. Stop legacy writes and scheduled integrations for the full refresh window.
2. Take and verify PostgreSQL and object-storage backups.
3. Confirm all six source databases with the read-only principal check and
   approved fingerprints.
4. Run the complete dry-run and review counts, key ranges, URLs, and target
   fingerprint.
5. Run the 98-table refresh/import once under its advisory lock.
6. Re-run dry-run/reconciliation, verify watermarks and attachment/object
   integrity, then resume writers.

## Chromium sandbox for PDFs

The `web` and `worker` services both print PDFs with Chromium. By default it runs
without its own sandbox, because the default seccomp profile of container
runtimes blocks the user namespaces the sandbox needs. To turn it on, give both
services the profile and the variable together:

```yaml
services:
  web:
    environment:
      PDF_CHROMIUM_SANDBOX: '1'
    security_opt:
      - seccomp=./docker/seccomp-chromium.json
  worker:
    environment:
      PDF_CHROMIUM_SANDBOX: '1'
    security_opt:
      - seccomp=./docker/seccomp-chromium.json
```

Compose resolves the path from the project directory; for a single container use
`--security-opt seccomp=docker/seccomp-chromium.json`. `scheduler` and
`storage-init` do not print PDFs and keep the default profile.

- Keep the image's non-root user. Chromium refuses to run sandboxed as root.
- Keep the `SYS_CHROOT` capability, which runtimes grant by default. With
  `cap_drop: [ALL]`, add `cap_add: [SYS_CHROOT]`.
- `no-new-privileges` works with the sandbox.
- Do not use an unconfined seccomp profile, privileged mode or `SYS_ADMIN` for
  this. Each removes protection from the whole container.

If the sandbox cannot start, PDFs fail with an error that names this section.
SafeOps never falls back to running without it. After turning it on, export one
PDF from the web app and check that one worker PDF job (a scheduled report, for
example) completes. To go back, unset `PDF_CHROMIUM_SANDBOX`.

**Swarm.** `docker stack deploy` ignores `security_opt`, so
`deploy/dokploy-dev.compose.yaml` can only pass the variable. The profile has to
be the daemon default (`"seccomp-profile": "/path/to/seccomp-chromium.json"` in
`/etc/docker/daemon.json`, then a daemon restart) on every node that runs `web` or
`worker`. That applies it to every container on the node without its own profile,
so leave the variable unset if that is not acceptable. This route has not been
tested for SafeOps.

**Where the profile comes from.** `docker/seccomp-chromium.json` is
[`seccomp/default.json`](https://github.com/moby/profiles/blob/seccomp/v0.3.0/seccomp/default.json)
from `moby/profiles`, tag `seccomp/v0.3.0` (Apache-2.0, SHA-256
`6416b47770785a41ac59073cdc77d9fe98517df2799dc83ef207e622de3053f6`), plus four
rules at the end whose comments start with `SafeOps:`:

- `clone` with `CLONE_NEWUSER` only;
- `clone` with `CLONE_NEWUSER`, `CLONE_NEWPID` and `CLONE_NEWNET` together;
- `clone` with `CLONE_NEWPID` only;
- `unshare` with `CLONE_NEWUSER` only.

Mount, IPC, UTS and cgroup namespaces, `setns` and `mount` stay blocked. The
profile replaces the runtime's own default, so refresh it when moby publishes a
new one: take the new `default.json`, append the four rules, and update the tag
and hashes here and in `packages/forms-pdf/src/chromium-sandbox.test.ts`.

## Secrets and incident response

- Rotate a credential immediately after suspected output/log exposure. Update
  the secret manager, canary the new credential, revoke the old one, and verify
  dependent services.
- Treat `BETTER_AUTH_SECRET` as an encryption key, not only a session secret. A
  rotation requires a planned reseal/invalidation procedure for stored provider
  secrets, kiosk PIN peppers, and signed editor/session tokens.
- Keep `ATTACHMENT_CAPABILITY_SECRET` separate and stable across every web
  replica and deployment. Rotating it immediately invalidates every persisted
  attachment URL; rotate only with a coordinated capability-URL backfill.
- Attachment capabilities remain session- and tenant-RLS-gated, but are still
  bearer material. Configure reverse-proxy/access logs to redact the `cap`
  query parameter and never copy capability URLs into incident tickets. The
  attachment route sets `Referrer-Policy: no-referrer` on its redirect.
- Preserve GitHub Actions, Dokploy, application, PostgreSQL, Redis, and object
  audit evidence during an incident. Do not paste secret-bearing logs into a
  public issue.
- Readiness returning green is necessary but not sufficient: verify a real
  tenant-scoped read, worker dependency health, queue progress, and storage
  signed read/write after recovery.

Explicit web deployment labels include both the native app routes and the legacy
redirect. Dokploy does not add its automatic domain labels when custom deploy
labels already exist. Keep the app host, backend port, and overlay network in
the same generated routing definition and verify every ingress node.

## Application diagnostics

Web request and browser failures produce structured JSON container logs even
when Sentry has no DSN. Configure persistent host container-log retention (see
**Persistent container logs**) before deploying. Optional Sentry still receives
its existing reports when configured; the local diagnostic path does not depend
on Sentry or introduce another database log table.

Each incoming Node HTTP request receives a server-generated
`x-beaconhs-request-id`. The server overwrites supplied IDs. Authentication adds
`actorUserId`, `effectiveUserId` and `tenantId` only after resolving the session
and active tenant. Impersonation keeps the real and effective actors distinct.
The same `requestId` is included in audit metadata. Audit rows also retain a
bounded user agent and the TCP socket peer address, marked
`actorIpSource: socket-peer`; behind Traefik this is the proxy address, not a
verified employee address. Forwarded IP headers are not trusted for attribution.

Kiosk PIN limits use the address our own proxy adds to `X-Forwarded-For`. Set
`TRUSTED_PROXY_HOPS` to the number of proxies that add an entry: `1` for Traefik
alone (the default), `2` when a CDN is in front and Traefik trusts its header.
A value that is too high lets clients choose their own address.

Live request identity is removed when the response finishes or disconnects.

Search retained logs for `browser_diagnostic`, `request_error` or
`http_response`, then filter by the employee's user ID, tenant ID, release and
time. Browser diagnostics include a random browser-profile `deviceId` (a
correlation hint, never an identity or authorization claim), coarse browser
category, module family, client release when present, safe error type, numeric
framework digest and up to
five static JavaScript asset positions. They exclude error messages, full
stacks, record IDs, query strings, cookies, tokens, SQL and form contents.
`deployment_stale` events distinguish a version mismatch from a framework
`action_not_found` response. `request_cancelled` and `response_stream_closed`
events identify cancellations separately from crashes; cancelled browser
promises are suppressed. Framework failures that precede authentication may
have no actor, so use the authenticated browser deployment event to correlate
stale actions where available.

`event_loop_delay` records a delayed visible-page heartbeat: a callback scheduled
every two seconds ran 3–30 seconds late. It works in Safari as well as Chromium
and Firefox, without relying on the Long Tasks API. Visibility, focus and page
lifecycle changes reset the baseline; longer gaps are treated as suspension or
sleep. The only extra measurement is integer `delayMs`. This is evidence of
main-thread delay, not proof of a crash or its cause. It shares the same
redaction, deduplication and rate limits as exception capture.

The browser endpoint accepts only authenticated JSON POSTs from the configured
public origin (`PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_URL`, then `APP_URL`). It
requires a valid tenant context, validates a strict bounded schema, caps the
streamed body at 4 KiB with a 10-second read deadline and uses the shared Redis limiter (30 events per actor
and tenant per minute). Browser sending is separately bounded and deduplicated.
Failures in logging, network delivery or optional monitoring never block an
employee's work. Failed delivery is best-effort; a tab that cannot execute any
JavaScript cannot send a browser event.

After deployment, sign in, open the browser console and send this harmless
verification event:

```javascript
await fetch('/api/diagnostics', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    kind: 'smoke',
    routeFamily: 'other',
    deviceId: crypto.randomUUID(),
    errorType: 'Other',
    positions: [],
  }),
})
```

Expect HTTP 204 and a retained `browser_diagnostic` log entry with `kind: smoke`,
the authenticated actor and tenant, current release and a request ID. This
checks capture and retention without crashing the app or creating tenant data.
Check the same event after the next web deployment to prove retention survives
container replacement. Keep access to these identity-bearing operational logs
restricted to authorized operators. This capture path does not by itself
provide an external alert destination; configure and verify an operator alert
route separately if automated paging is required.
