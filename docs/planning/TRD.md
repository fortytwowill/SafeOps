# Technical requirements

Checked against `fc6d823c` on 2026-12-23.

## Where it runs

SafeOps is a web app for phones, tablets and desktops. It can be installed from the browser through `apps/web/src/app/manifest.webmanifest`. Pages need a connection. The service worker (`apps/web/public/sw.js`) stores only an offline page. Unsent edits on an open form or record are kept in IndexedDB and sent later (`apps/web/src/lib/offline-drafts`).

One Docker image runs four roles, chosen by `APP_ROLE` in `docker/entrypoint.sh`:

| Role           | Entry point                       | Job                                                                                         |
| -------------- | --------------------------------- | ------------------------------------------------------------------------------------------- |
| `web`          | `apps/web/server.js`              | Next.js standalone server: pages, server actions, route handlers                            |
| `worker`       | `apps/worker/src/index.ts`        | Eight BullMQ consumers: emails, pdfs, notifications, scheduled, reports, outbound, push, ai |
| `scheduler`    | `apps/worker/src/scheduler.ts`    | Registers 13 recurring jobs in Redis, then exits                                            |
| `storage-init` | `apps/worker/src/storage-init.ts` | Creates or checks the storage bucket, then exits                                            |

```mermaid
flowchart LR
  browser[Browser] --> web[Web: Next.js]
  web --> pg[(PostgreSQL 19)]
  web --> redis[(Redis 7)]
  web --> storage[(S3 storage)]
  web <--> collabora[Collabora, optional]
  scheduler[Scheduler] --> redis
  redis <--> worker[Worker]
  worker --> pg
  worker --> storage
  worker --> out[Email, SMS, push, AI, integrations]
```

A change that must notify someone writes a row to `domain_event_outbox` in the same transaction. A job reads pending rows every minute, so a notification is not lost when Redis is down at the time of the change.

## Stack

Versions come from the package manifests, and from the installed packages where a range is declared.

| Part                 | Choice                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| Runtime and packages | Bun 1.5.0; Node 24.24.0 for the tasks in [ADR 0002](../adr/0002-run-on-bun-with-documented-node-only-paths.md) |
| Monorepo             | Bun workspaces and Turborepo: `apps/web`, `apps/worker`, `packages/*`                                          |
| Language             | TypeScript 6.0.3, strict                                                                                       |
| Web                  | Next.js 16.4.6 (App Router), React 19.3.1                                                                      |
| Styling              | Tailwind CSS 4.3.5, `@beaconhs/ui`, `lucide-react` icons, Mantine 9.9.2                                        |
| Data access          | Drizzle ORM 0.45.4 over postgres.js                                                                            |
| Login                | Better Auth 1.7.32                                                                                             |
| Jobs                 | BullMQ 6.9.3 on Redis 7                                                                                        |
| Languages            | next-intl with stored codes `en`, `fr`, `es`, formatted as `en-CA`, `fr-CA`, `es-419`                          |
| PDF and Office       | Puppeteer with headless Chrome; LibreOffice and poppler in the image                                           |
| Tests                | Vitest 5 on Bun, plus Bun's own runner for some packages                                                       |
| Errors               | Sentry, optional                                                                                               |

The package scope `@beaconhs/*`, the root package name `beaconhs`, database role names and environment variable names keep the upstream name on purpose ([ADR 0001](../adr/0001-maintain-safeops-as-a-small-seam-fork-of-beaconhs.md)).

Main packages:

| Package                                                                                           | Responsibility                                                       |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `packages/db`, `packages/tenant`, `packages/auth`                                                 | Schema, migrations and RLS; request context and permissions; login   |
| `packages/forms-core`, `packages/forms-pdf`, `packages/design-studio`                             | Form schema, logic and scoring; PDF rendering; template design       |
| `packages/compliance`, `packages/reports`, `packages/analytics`, `packages/briefs`                | Obligations; reports; Insights; AI briefs                            |
| `packages/events`, `packages/jobs`, `packages/audit`                                              | Domain events; queues; audit rows                                    |
| `packages/storage`, `packages/emails`, `packages/email-render`, `packages/sms`, `packages/office` | Files, messages and document conversion                              |
| `packages/sync`, `packages/integrations`, `packages/ai`, `packages/crypto`                        | Inbound data; outbound automations; AI providers; sealed credentials |
| `packages/ui`, `packages/i18n`, `packages/safeops-brand`                                          | Components; translations; product name                               |
| `packages/appkit-feedback`                                                                        | Issue reports filed to GitHub                                        |

## Database

PostgreSQL 19 (`postgres:19.0-alpine` in `docker-compose.yml`) with the `pg_trgm` and `pgcrypto` extensions. The schema has 206 tables; 200 are covered by row-level security (RLS). Tables, access rules and deletion are in [the backend schema](BACKEND-SCHEMA.md).

| Connection                | Database role       | Used for                                            |
| ------------------------- | ------------------- | --------------------------------------------------- |
| `DATABASE_URL`            | `beaconhs_app`      | Normal requests; RLS applies                        |
| `SUPERADMIN_DATABASE_URL` | `beaconhs_super`    | Cross-tenant work; bypasses RLS                     |
| `AUTH_DATABASE_URL`       | `beaconhs_auth`     | Better Auth: sessions, passwords, tokens            |
| `MIGRATION_DATABASE_URL`  | `beaconhs_migrator` | Migrations only; never given to a running container |
| Backup scripts            | `beaconhs_backup`   | Read-only backups                                   |

`beaconhs_owner` owns the objects and cannot log in. Runtime traffic may pass through PgBouncer in transaction mode, because the tenant setting lasts only for one transaction. Set `SUPERADMIN_DATABASE_URL` in every real deployment: without it, cross-tenant work falls back to `beaconhs_app` and the policies reject it.

## Login and roles

- Better Auth with email and password (8 characters or more) or a one-time magic link that lasts 15 minutes.
- Sign-up is disabled. An administrator invites each person.
- Emails with a one-time sign-in link are delivered in full, but the email log keeps and shows only their recipient, subject and status.
- Password reset links last one hour. Setting a new password this way signs the person out on every device. Sessions last 30 days and refresh daily.
- Old bcrypt hashes from a migrated system still work. New passwords use Better Auth's own hash.
- There is no multi-factor login and no single sign-on. A search of `packages/auth/src` and `apps/web/src` found no implementation.
- A super-admin can impersonate a member for 30 minutes. A banner shows it, exports are blocked, and the audit log names the real administrator.
- Four built-in roles: worker, foreman, safety manager and tenant admin. The full access matrix is in [the backend schema](BACKEND-SCHEMA.md).

## Payments

None. The app has no payment provider, price, plan or subscription table. Billing is out of scope in [the PRD](PRD.md).

## Hosting

Production hosting is not decided. No SafeOps deployment is recorded in the repository.

What exists:

- `Dockerfile` builds one image, for `linux/amd64` or `linux/arm64`, that runs as an unprivileged user.
- `PDF_CHROMIUM_SANDBOX=1` with `docker/seccomp-chromium.json` runs the PDF browser in its own sandbox on `web` and `worker`. It is off by default.
- `.github/workflows/safeops-image.yml` builds the image and tests every role. It does not publish it.
- `deploy/dokploy-dev.compose.yaml`, `deploy/k8s/` and `.github/workflows/deploy-dev.yml` are upstream's Dokploy and Kubernetes setups. SafeOps keeps them but does not run them; the Kubernetes files start upstream's Node bundle, which the SafeOps image does not contain.
- `deploy/maintenance.html` is a static page a proxy can show during an outage. No proxy configuration uses it yet.
- Local services run on Kiri with `docker-compose.yml`. CI keeps `docker compose`.

A host must provide PostgreSQL 19 with point-in-time recovery, Redis 7 with append-only persistence, private S3 storage, HTTPS, secret storage and log retention. Use [the production runbook](../PRODUCTION_RUNBOOK.md) for deployment, backup and rollback, and [the quick start](../QUICKSTART.md) for local setup.

## External integrations

"Operator" is the person who runs the installation. Provider keys entered in the app are sealed before they are stored (`packages/crypto`).

| Service                                                                                      | What it does                                       | Who holds the key                                   | Required or optional                             |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------ |
| S3 storage: Cloudflare R2 or MinIO                                                           | Stores files, photos, signatures and PDFs          | Operator, environment                               | Required                                         |
| Redis 7                                                                                      | Queues, PIN and API rate limits, readiness check   | Operator, environment                               | Required                                         |
| Resend, SendGrid, Mailgun, Postmark or SMTP                                                  | Invitations, sign-in links, notifications, reports | Operator in `/platform/email`, or tenant if allowed | Required in production, since login links use it |
| Twilio, Vonage, MessageBird, Plivo or Telnyx                                                 | SMS                                                | Operator in `/platform/sms`, or tenant if allowed   | Optional                                         |
| Web Push (VAPID)                                                                             | Browser notifications                              | Operator, environment                               | Optional                                         |
| Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, DeepSeek, Mistral or a compatible endpoint | Assistant, form drafting, journal help, briefs     | Operator in `/platform/ai`, or tenant if allowed    | Optional                                         |
| Collabora Online                                                                             | Edits Word and PowerPoint files in the browser     | No key; operator sets `COLLABORA_URL`               | Optional                                         |
| Sentry                                                                                       | Error reports                                      | Operator, environment                               | Optional                                         |
| GitHub API                                                                                   | Files "Report an issue" entries                    | Operator, sealed in platform settings               | Optional                                         |
| Database, CSV, HTTP JSON, NetSuite, Nango and Unity (fleet) connectors                       | Bring in people, equipment and other data          | Tenant, sealed in `sync_connections`                | Optional                                         |
| Email, HTTP, Slack, Google Sheets and SQL destinations                                       | Send data out after an event or on a schedule      | Tenant, sealed in `tenant_integrations`             | Optional                                         |
| OpenStreetMap tiles and Nominatim                                                            | Maps and address search                            | No key                                              | Optional                                         |
| cardPresso Web Print Server                                                                  | Prints plastic cards                               | Tenant, `/admin/printing`                           | Optional                                         |
| Google Fonts                                                                                 | Supplies JetBrains Mono at build time              | No key                                              | Required to build the web app                    |

Bug reports use the platform email provider and go to `BUG_REPORT_EMAIL` ([ADR 0013](../adr/0013-email-bug-reports-to-the-operator.md)). The environment variable list is in [the backend guide](../BACKEND.md).

## Sensitive data and who sees it

| Data                                                     | Where                                                         | Who sees it                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Injuries, treatment, hospital, lost time                 | `incidents`, `incident_injuries`, `incident_lost_time_events` | People whose incident read tier covers the record: all, own sites, or own reports |
| Birth date, emergency contact, hire dates, private notes | `people`                                                      | The person, and those allowed by `canAccessPersonPrivateDetails`                  |
| Signatures, photos and files                             | Private storage, `attachments`                                | Only through an authorized or expiring address                                    |
| Equipment location history                               | `equipment_telemetry_observations`                            | Equipment readers; kept 90 days by default                                        |
| Site sign-ins                                            | `kiosk_scans`                                                 | `admin.users.manage` or `admin.audit.read`; kept 1,095 days by default            |
| Passwords, session tokens                                | `account`, `session`                                          | Nobody through the app; passwords are hashed                                      |
| Kiosk PIN                                                | `tenants.kiosk_pin`                                           | Nobody; stored as a salted scrypt hash                                            |
| API keys                                                 | `api_keys`                                                    | Shown once at creation; only a hash and a prefix are stored                       |
| Provider and connector secrets                           | Platform, tenant and connector settings                       | Sealed with AES-256-GCM; not shown again                                          |
| Prompts and tenant data sent to AI                       | The chosen AI provider                                        | That provider, under the operator's or tenant's contract                          |
| Bug report text, screenshot, name, email, workspace      | Operator's inbox                                              | The operator                                                                      |

Protective measures in the code: a strict per-request content security policy (`apps/web/src/lib/security-headers.ts`), checks on outbound addresses for connectors and AI endpoints, and limits on PIN attempts (a wait after 8 wrong PINs from one address or 30 in one tenant, doubling from one minute to one hour; a kiosk that used the right PIN in the last week is exempt from the tenant-wide wait and may see 30 wrong PINs an hour, which a right PIN does not reset) and API calls (600 per minute).

## Choices, reasons and what was rejected

| Choice                                                                                                                                                                                                                         | Reason                                                                                               | Rejected                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Small-seam fork of BeaconHS ([0001](../adr/0001-maintain-safeops-as-a-small-seam-fork-of-beaconhs.md))                                                                                                                         | Keeps upstream merges possible                                                                       | Wide rename or rewrite              |
| Bun, with Node for listed tasks ([0002](../adr/0002-run-on-bun-with-documented-node-only-paths.md))                                                                                                                            | One runtime for install, web, worker and tests                                                       | Removing Node completely            |
| PostgreSQL 19 ([0003](../adr/0003-use-postgresql-19.md))                                                                                                                                                                       | Longer support, and no production data to move                                                       | Staying on 16                       |
| BullMQ on Redis today ([0004](../adr/0004-move-queues-to-the-bullmq-postgresql-backend.md))                                                                                                                                    | It is what the code runs. The move to a PostgreSQL backend is proposed, not approved and not started | pg-boss; a custom queue             |
| In-house form engine ([0005](../adr/0005-keep-the-in-house-form-engine-not-formily.md))                                                                                                                                        | Fits React 19, saved forms, scoring and PDFs                                                         | Formily                             |
| One brand seam ([0006](../adr/0006-render-the-product-name-through-one-brand-seam.md))                                                                                                                                         | Upstream text keys are hashes and must not change                                                    | Search and replace                  |
| Blue through the `teal-*` names ([0007](../adr/0007-alias-the-teal-palette-to-safeops-blue.md))                                                                                                                                | Leaves about 1,800 class names untouched                                                             | Rewriting every class               |
| Translation overlays ([0008](../adr/0008-ship-safeops-translations-as-overlays.md))                                                                                                                                            | Upstream catalogues are generated and would conflict                                                 | Editing upstream catalogues         |
| Dependency pins and holds ([0009](../adr/0009-clear-the-dependency-advisories-inherited-from-upstream.md), [0010](../adr/0010-update-dependencies-within-major-versions.md), [0011](../adr/0011-update-major-dependencies.md)) | Clears advisories without breaking patched packages                                                  | Updating everything at once         |
| Repository named SafeOps ([0012](../adr/0012-rename-the-github-repository-to-safeops.md))                                                                                                                                      | Matches the product; code names stay                                                                 | Renaming packages too               |
| Bug reports by email ([0013](../adr/0013-email-bug-reports-to-the-operator.md))                                                                                                                                                | Reuses email delivery with no new table                                                              | Storing screenshots in the database |
| Image for amd64 and arm64 ([0014](../adr/0014-build-the-image-for-arm64-as-well.md))                                                                                                                                           | Runs on arm64 hosts without emulation; CI builds and tests both CPU types                            | An amd64-only image                 |
| Isolation in the database                                                                                                                                                                                                      | A missed filter in app code cannot expose another tenant's rows                                      | App-only filtering                  |

SafeOps shares some choices with its sibling projects Waycheck and iCTRL: Bun, PostgreSQL 19, and the Allo and JetBrains Mono fonts with the blue palette. Its UI kit is moving to Mantine inside (ADR 0015); it keeps its own translation system, and database-level isolation.

### Licence duties

- The licence is AGPL-3.0-or-later. Keep `LICENSE` unchanged.
- Keep `NOTICE`. It records the BeaconHS copyright, the SafeOps modifications from 2026-12-19, both source addresses and the starting commit of the change history.
- People who use a modified version over a network must be offered its source. The public `/source` page and the account menu do this, and link to the running commit.
- Keep upstream notices, mark modified files, and keep the change history in git.

## Open questions

1. Where will production run, and in which country will its data stay?
2. Should queues move from Redis to PostgreSQL (ADR 0004)?
3. Is multi-factor login required before launch, at least for administrators?
4. Which email, SMS and AI providers will the operator use, and may tenants bring their own?
5. The `tenants.region` value is stored, but no code was found that places data by region. Should it be removed or made real?
6. Will Collabora be offered? Production needs it on its own HTTPS address (`docs/PRODUCTION_RUNBOOK.md`).
7. What recovery targets does the owner approve? The runbook suggests losing at most 15 minutes of data and recovering in 4 hours.
