# SafeOps specification

SafeOps is a maintained, modified fork of BeaconHS, an HSE (health, safety, environment) platform for industrial construction. It keeps BeaconHS's tenant isolation, audit trail and form engine while presenting the product under the SafeOps name. The code is licensed AGPL-3.0-or-later. This specification describes the tree pinned to upstream commit `abe32fe4c2d48fee740b88b0756f11c46f58535d` (2026-12-03); the GitHub repository is `fortytwowill/SafeOps`, and code identifiers still use `beaconhs`.

## Modules

The sidebar comes from `apps/web/src/lib/nav/registry.ts`. The resolver in `apps/web/src/lib/nav/resolve.ts` adds the two built-in form templates as pinned entries. Routes below are folder paths under `apps/web/src/app`; folders marked outside `(app)` have no AppShell and no signed-in user.

| Module             | What it does                                                                     | Route folder                                       | Main packages / tables                                                                      |
| ------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Dashboard          | Landing page with KPIs and in-progress work                                      | `apps/web/src/app/(app)/dashboard`                 | `packages/analytics`; `user_dashboard_layouts`, `role_dashboard_layouts`                    |
| Assistant          | Chat assistant over tenant data                                                  | `apps/web/src/app/(app)/assistant`                 | `packages/ai`; `ai_conversations`, `ai_messages`, `ai_conversation_shares`                  |
| Feed               | Read-only activity timeline of journals, incidents, corrective actions and forms | `apps/web/src/app/(app)/feed`                      | `journal_entries`, `incidents`, `corrective_actions`, `form_responses`                      |
| Workspace          | Personal hub of self-scoped records and history                                  | `apps/web/src/app/(app)/my`                        | `people`, `incidents`, `inspection_records`, `hazid_assessments`, `training_records`        |
| Inbox              | Notifications, preferences and web push subscriptions                            | `apps/web/src/app/(app)/notifications`             | `notifications`, `notification_preferences`, `webpush_subscriptions`                        |
| Site inspections   | Inspection types, records, criteria and attachments                              | `apps/web/src/app/(app)/inspections`               | `inspection_types`, `inspection_records`, `inspection_record_criteria`                      |
| Hazard assessments | HAZID assessments, hazards, tasks, PPE and sign-off rounds                       | `apps/web/src/app/(app)/hazard-assessments`        | `hazid_assessments`, `hazid_assessment_hazards`, `hazid_signing_rounds`                     |
| Journals           | Daily site journals with photos and tags                                         | `apps/web/src/app/(app)/journals`                  | `journal_entries`, `journal_entry_photos`, `journal_tags`                                   |
| Incidents          | Incident reports, people, injuries, root cause and prevention steps              | `apps/web/src/app/(app)/incidents`                 | `incidents`, `incident_injuries`, `incident_root_cause_whys`, `incident_preventative_steps` |
| Corrective actions | Corrective action register with completion steps and photos                      | `apps/web/src/app/(app)/corrective-actions`        | `corrective_actions`, `ca_complete_steps`, `ca_photos`                                      |
| Toolbox talks      | Built-in `toolbox-talk` form template, pinned in the sidebar                     | `apps/web/src/app/(app)/apps/by-key/[key]`         | `packages/db/src/seed/toolbox-template.ts`; `form_templates`, `form_responses`              |
| Lift plans         | Built-in `lift-plan` form template with crane lift checklist                     | `apps/web/src/app/(app)/apps/by-key/[key]`         | `packages/db/src/seed/lift-plan-template.ts`; `form_templates`, `form_responses`            |
| Flows              | Flow editor and gates on a form template                                         | `apps/web/src/app/(app)/apps/templates/[id]/flows` | `packages/forms-core`; `form_automations`, `flow_gates`                                     |
| Field tools        | Safe-distance calculator and pinned forms                                        | `apps/web/src/app/(app)/tools`                     | `safe_distance_records`, `safe_distance_segments`, `form_templates`                         |
| Training           | Courses, classes, records, certificates, skills and assessments                  | `apps/web/src/app/(app)/training`                  | `training_courses`, `training_classes`, `training_records`, `training_certificates`         |
| Documents          | Controlled documents, versions, reviews, acknowledgements and books              | `apps/web/src/app/(app)/documents`                 | `documents`, `document_versions`, `document_reviews`, `document_books`                      |
| User guide         | Permission-aware help articles and guided tours                                  | `apps/web/src/app/(app)/help`                      | `walkthrough_settings`, `walkthrough_progress`                                              |
| People             | Employees, org units, crews, titles, groups and files                            | `apps/web/src/app/(app)/people`                    | `people`, `tenant_users`, `org_units`, `crews`, `person_files`                              |
| Locations          | Customer and project org units with contacts                                     | `apps/web/src/app/(app)/locations`                 | `org_units`, `customer_contacts`                                                            |
| Account            | Personal profile, password and saved signature                                   | `apps/web/src/app/(app)/account`                   | `users`, `people`, `attachments`                                                            |
| Equipment          | Items, types, categories, inspections, maintenance and station                   | `apps/web/src/app/(app)/equipment`                 | `equipment_items`, `equipment_types`, `equipment_inspection_records`                        |
| Work orders        | Equipment work orders                                                            | `apps/web/src/app/(app)/equipment/work-orders`     | `equipment_work_orders`, `equipment_items`                                                  |
| PPE                | PPE types, issue register, inspections and annual records                        | `apps/web/src/app/(app)/ppe`                       | `ppe_types`, `ppe_items`, `ppe_issues`, `ppe_inspections`                                   |
| Compliance         | Obligations hub with "Mine", ageing and expiry views                             | `apps/web/src/app/(app)/compliance`                | `compliance_obligations`, `compliance_status`, `compliance_dispatches`                      |
| Insights           | Cards, dashboards and data sources                                               | `apps/web/src/app/(app)/insights`                  | `packages/analytics`; `insight_cards`, `insight_dashboards`, `data_sources`                 |
| Reports            | Report definitions, schedules, runs and briefs                                   | `apps/web/src/app/(app)/reports`                   | `packages/reports`, `packages/briefs`; `report_definitions`, `report_runs`                  |
| Integrations       | Tenant integrations and export log                                               | `apps/web/src/app/(app)/admin/integrations`        | `packages/integrations`; `tenant_integrations`, `integration_export_log`                    |
| Admin              | Users, roles, settings, email, SMS, audit and API keys                           | `apps/web/src/app/(app)/admin`                     | `roles`, `role_assignments`, `api_keys`, `audit_log`, `platform_settings`                   |
| Builder apps       | Form template library, designer, response filling and sessions                   | `apps/web/src/app/(app)/apps`                      | `form_templates`, `form_template_versions`, `form_responses`, `form_response_steps`         |
| Platform           | Cross-tenant platform administration for super admins                            | `apps/web/src/app/(app)/platform`                  | `tenants`, `users`, `platform_settings`                                                     |
| Kiosk              | Shared-tablet sign-in and sign-out by tenant slug and PIN (outside `(app)`)      | `apps/web/src/app/kiosk`                           | `kiosk_scans`, `tenant_users`, `people`                                                     |
| Equipment kiosk    | Tablet check-in and check-out with a scan gun (outside `(app)`)                  | `apps/web/src/app/equipment-kiosk`                 | `equipment_checkouts`, `equipment_items`, `equipment_station_settings`                      |
| Verify             | Public certificate and person-badge verification by token (outside `(app)`)      | `apps/web/src/app/verify`                          | `training_certificates`, `training_skill_certificates`, `people`                            |

## Tenancy and RLS invariants

Every tenant query runs through row-level security. The policy, role model and request context are defined in `packages/db/src/rls.ts`, `packages/db/src/client.ts`, `packages/tenant/src/index.ts` and `scripts/cluster/provision.sql`. `docs/TENANT_RELATIONAL_INTEGRITY.md` records the relational-integrity limits.

1. Every tenant-owned table has a `tenant_id` column. The 199 tables are listed in `TENANT_SCOPED_TABLES` in `packages/db/src/rls.ts`. The Better Auth tables `user`, `session`, `account` and `verification` are global and are not in the list.
2. `applyRlsPolicies` in `packages/db/src/migrate.ts` installs the policy on every listed table in one transaction. It uses `DROP POLICY IF EXISTS`, so migration re-runs are safe.
3. Policy `tenant_isolation` is a single equality on the request tenant: `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`. `nullif` maps the empty string left by a pooled session to NULL, so no row matches instead of throwing `22P02`. `report_definitions` is the one exception: SELECT also allows built-ins with `tenant_id IS NULL`, while insert, update and delete use separate policies.
4. Each listed table has both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. FORCE applies the policy even to the object owner. Bypass is a role attribute, not a GUC, so there is no `OR bypass` branch in the predicate; that keeps the predicate index-usable.
5. Five database roles exist in `scripts/cluster/provision.sql`. `beaconhs_owner` is `NOLOGIN` and owns the schema and objects. `beaconhs_migrator` logs in and can `SET ROLE beaconhs_owner`; the app never uses it. `beaconhs_app` is the runtime DML role, with no ownership and `NOBYPASSRLS`. `beaconhs_super` has `BYPASSRLS` for cross-tenant work and no ownership. `beaconhs_backup` has `BYPASSRLS` and read-only grants for logical backups.
6. `db` in `packages/db/src/client.ts` connects as `beaconhs_app`; `superDb` connects as `beaconhs_super`. `withTenant(db, tenantId, fn)` opens a transaction and calls `set_config('app.tenant_id', tenantId, true)`, so the setting ends with the transaction. `makeTenantContext` binds `ctx.db` to `withTenant` for the active tenant. `withSuperAdmin(db, fn)` ignores the handle it is passed and always uses `superDb`.
7. A request has exactly one active tenant. `getRequestContext` in `apps/web/src/lib/auth.ts` resolves the membership and builds a `RequestContext` with `tenantId` and `ctx.db`. Consumers call `ctx.db(...)`; direct `db` access is reserved for global tables and explicit super-admin paths.
8. PostgreSQL skips RLS during internal referential-integrity checks. Child-to-parent relationships between tenant tables therefore use composite `(tenant_id, parent_id)` foreign keys. `docs/TENANT_RELATIONAL_INTEGRITY.md` snapshots 22 residual single-column edges as a ratchet and covers 42 attachment references through a separate manifest. Adding or retargeting an edge fails the database tests until reviewed.
9. Production may route app traffic through the PgBouncer transaction pooler (`packages/db/src/client.ts`). Cross-tenant writes must use `beaconhs_super` and `SUPERADMIN_DATABASE_URL`; without it the `WITH CHECK` fails loudly rather than writing into the wrong tenant.

## Roles and permissions

A user belongs to a tenant through `tenant_users`. `packages/db/src/schema/iam.ts` defines `roles`, `role_assignments`, `user_permission_overrides` and `PERMISSION_CATALOGUE`. A role holds an array of permission keys such as `incidents.read.all`, `forms.response.create` or `admin.users.manage`. A role assignment also holds a `RoleScope`: `tenant`, `sites`, `team`, `people`, `crews` or `self`.

`resolveMembershipAccess` in `packages/tenant/src/index.ts` joins assignments to roles, unions their permission keys, then applies per-user `grant` and `deny` overrides; denies win. `activeRoleId`, set by the role switcher, narrows the union to one assigned role. `can(ctx, perm)` grants super admins, exact matches, wildcard keys such as `incidents.*`, and read-tier coverage where `read.all` or `read.site` covers a narrower request. `assertCan` throws `ForbiddenError`. `assertNotImpersonating` blocks identity-sensitive actions during admin impersonation. `RequestContext` carries `permissions`, `scopes`, `activeRoleId`, `membership` and `personId`; super-admin contexts get the `*` permission in `apps/web/src/lib/auth.ts`.

Four built-in roles are declared in `BUILTIN_ROLES` in `packages/db/src/schema/iam.ts`: `worker`, `foreman`, `safety_manager` and `tenant_admin`. `seedBuiltInRoles` in `packages/db/src/seed/tenant-defaults.ts` inserts them for each new tenant. Tenants can add roles and override permissions; `scopes` are also used by `recordVisibilityWhere` in `packages/tenant/src/visibility.ts` for record visibility within a tenant.

## Runtime topology

One Docker image serves every process; `docker/entrypoint.sh` selects the role with `APP_ROLE=web|worker|scheduler|storage-init` (`Dockerfile:1-4,88-99`). `web` runs the Next 16 standalone server. `worker` runs `apps/worker/src/index.ts` with eight BullMQ consumers (emails, pdfs, notifications, scheduled, reports, outbound, push and ai). `scheduler` runs `apps/worker/src/scheduler.ts`, registers the repeatable jobs in Redis and exits. `storage-init` runs `apps/worker/src/storage-init.ts`.

PostgreSQL 19 holds application data; the app uses postgres.js and Drizzle and runs tenant work under RLS (`packages/db/src/client.ts`). Redis 7 holds BullMQ state, one fixed-window rate limiter (`packages/jobs/src/rate-limit.ts`) and the readiness ping (`apps/worker/src/health.ts`). Object storage is S3-compatible: Cloudflare R2 in production and MinIO in development (`packages/storage/src/index.ts`). Email providers are Resend, SendGrid, Mailgun, Postmark and SMTP (`packages/emails/src/providers.ts`). SMS providers are Twilio, Vonage, MessageBird, Plivo and Telnyx (`packages/sms/src/providers.ts`). Collabora is an optional `collabora` Compose profile for Word and PowerPoint editing through `/wopi/files/*` routes (`docker-compose.yml:71-90`).

```mermaid
flowchart LR
  web[Web: Next standalone] --> pg[(PostgreSQL 19)]
  web --> redis[(Redis 7)]
  web --> storage[(S3 storage: R2 or MinIO)]
  web --> mail[Email and SMS providers]
  web --> collabora[Collabora via WOPI]
  collabora --> web
  redis --> worker[Worker: BullMQ consumers]
  worker --> redis
  scheduler[Scheduler] --> redis
  worker --> pg
  worker --> storage
  worker --> mail
```

## Locales and themes

`SUPPORTED_LOCALES` in `packages/i18n/src/index.ts` is `en`, `fr` and `es`; `en` is the default. Catalogues live in `packages/i18n/src/messages/en.json`, `fr.json` and `es.json` and are returned by `getAppMessages` in `packages/i18n/src/messages.ts`. A message key is a hash of the exact English source text, produced by `systemMessageKey` in `packages/i18n/src/system-key.ts`. `translateSystemCopy` looks up `Generated[systemMessageKey(source)]` and falls back to the source string when no key exists. Changing a catalogued English literal changes its key and breaks lookup.

Request locale is resolved in `apps/web/src/i18n/request.ts`: the signed-in context's `ctx.locale` wins; unauthenticated requests fall back to `localeFromAcceptLanguage` on `Accept-Language`. `ctx.locale` comes from the tenant's `defaultLanguage`, `enabledLanguages` and the membership's `localeOverride`, resolved by `resolveLocalePreferences` in `packages/i18n/src/index.ts` and `localeContext` in `apps/web/src/lib/auth.ts`. The time zone is `ctx.timezone`, or `America/Toronto` for public requests.

Themes are `light`, `dark` and `system`. `apps/web/src/components/theme-provider.tsx` stores the choice in `localStorage` under `theme`, resolves `system` with `matchMedia('(prefers-color-scheme: dark)')`, and toggles `.dark` and `.light` on `<html>`. The inline `THEME_INIT` script in `apps/web/src/app/layout.tsx` applies the same classes before first paint. `ThemeProvider` is mounted in `apps/web/src/app/(app)/layout.tsx`; `ThemeToggle` is in `apps/web/src/components/theme-toggle.tsx` and appears in the account menu. The `fr-CA` and `es-419` formatting tags, translation overlays and product-name seam are planned for later branches; they are not in this tree.

## Licence duties

SafeOps is distributed under AGPL-3.0-or-later. Keep `LICENSE` at the repository root unchanged. Keep `NOTICE`, which records the upstream BeaconHS copyright, the SafeOps modifications from 2026-12-19, both source URLs and the starting commit of the change history. AGPL section 13 requires that users interacting with the software over a network be offered the source of the modified version. Mark files you modify with modification notices, preserve upstream notices, and keep the change history in git. The fork rules and the list of SafeOps-owned files are in [ADR 0001](docs/adr/0001-maintain-safeops-as-a-small-seam-fork-of-beaconhs.md); that ADR also records the planned in-app source page.

## Stack and sibling alignment

|              | SafeOps                                            | Waycheck      | iCTRL                            | Adopted           |
| ------------ | -------------------------------------------------- | ------------- | -------------------------------- | ----------------- |
| Runtime      | Bun 1.5.0                                          | Bun 1.4.4     | Bun 1.4.5                        | yes               |
| Web          | Next 16.4.6                                        | Next 16.4.6   | Vite + Express 5                 | Next stays        |
| Database     | PostgreSQL 19, RLS                                 | PostgreSQL 19 | PostgreSQL 19, app-level scoping | 19 yes; RLS stays |
| Queue        | BullMQ on Redis                                    | pg-boss       | none                             | see ADR 0004      |
| UI kit       | `@beaconhs/ui` + Tailwind 4                        | Mantine 9     | Mantine 9                        | no Mantine        |
| Icons        | lucide                                             | Tabler        | lucide                           | lucide only       |
| Fonts, brand | Outfit, JetBrains Mono, blue, blue→orange gradient | same          | same                             | yes               |
| i18n         | next-intl, en / fr-CA / es-419                     | none          | i18next en / fr                  | own system stays  |

Siblings are Waycheck and iCTRL; "Adopted" says what SafeOps takes from them.

The `Fonts, brand` row and the `fr-CA / es-419` cell are target (branches safeops/design-theme and safeops/i18n-foundation). The queue decision is tracked in [ADR 0004](docs/adr/0004-move-queues-to-the-bullmq-postgresql-backend.md).
