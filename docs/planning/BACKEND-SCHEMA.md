# Backend schema

Checked against `fc6d823c` on 2026-12-23.

## What the app stores

SafeOps stores companies (tenants), their people and places, safety records, forms and answers, training, documents, equipment, PPE, compliance results, messages, reports, integration settings and an audit log. Files are in private S3 storage; the database holds their address and details.

The Drizzle schema in `packages/db/src/schema` is the source of truth. Migrations are in `packages/db/drizzle`. To add a table, follow [the backend guide](../BACKEND.md).

## Tables

There are **206 tables**. The count comes from a read-only script that matched `pgTable('name'` in `packages/db/src/schema/*.ts`: 206 matches, 206 unique names. Of these, 200 are in `TENANT_SCOPED_TABLES` in `packages/db/src/rls.ts`. The other six are `tenants`, `user`, `session`, `account`, `verification` and `platform_settings`.

28 core tables are described field by field below. The other 178 are listed by domain. "Required" means the column is `NOT NULL`; a default can fill it.

### Tenants and login

#### `tenants`

One company workspace.

| Field               | Type                                      | Required | Default                                                      | Notes                                                   |
| ------------------- | ----------------------------------------- | -------- | ------------------------------------------------------------ | ------------------------------------------------------- |
| `id`                | uuid                                      | yes      |                                                              | primary key                                             |
| `slug`              | text                                      | yes      |                                                              | unique; used in the kiosk address                       |
| `name`              | text                                      | yes      |                                                              |                                                         |
| `status`            | one of: `active`, `suspended`, `archived` | yes      | `active`                                                     | only `active` tenants can be used or run scheduled work |
| `region`            | text                                      | yes      | `ca-central-1`                                               | stored label only                                       |
| `default_language`  | text                                      | yes      | `en`                                                         |                                                         |
| `enabled_languages` | jsonb                                     | yes      | `['en']`                                                     |                                                         |
| `hierarchy`         | jsonb                                     | yes      | `{ customer: true, project: true, site: true, area: false }` |                                                         |
| `branding`          | jsonb                                     | yes      | `{}`                                                         |                                                         |
| `settings`          | jsonb                                     | yes      | `{}`                                                         | terminology, training options, sealed provider settings |
| `risk_matrix`       | jsonb                                     | no       |                                                              | empty means the built-in matrix                         |
| `kiosk_pin`         | text                                      | no       |                                                              | salted hash, never the PIN                              |

Also has `created_at` and `updated_at`.

#### `user`

One login, shared by every tenant the person belongs to. Global, no RLS.

| Field           | Type        | Required | Default           | Notes              |
| --------------- | ----------- | -------- | ----------------- | ------------------ |
| `id`            | text        | yes      |                   | primary key        |
| `email`         | text        | yes      |                   | unique             |
| `emailVerified` | boolean     | yes      | `false`           |                    |
| `name`          | text        | yes      |                   |                    |
| `image`         | text        | no       |                   |                    |
| `isSuperAdmin`  | boolean     | yes      | `false`           | platform-wide flag |
| `timezone`      | text        | yes      | `America/Toronto` |                    |
| `createdAt`     | timestamptz | yes      | `now`             |                    |
| `updatedAt`     | timestamptz | yes      | `now`             |                    |

#### `session`

One signed-in browser. Global, no RLS. The impersonation fields are filled only while a super-admin acts as someone else.

| Field                      | Type        | Required | Default | Notes            |
| -------------------------- | ----------- | -------- | ------- | ---------------- |
| `id`                       | text        | yes      |         | primary key      |
| `userId`                   | text        | yes      |         |                  |
| `token`                    | text        | yes      |         |                  |
| `expiresAt`                | timestamptz | yes      |         |                  |
| `ipAddress`                | text        | no       |         |                  |
| `userAgent`                | text        | no       |         |                  |
| `activeTenantId`           | uuid        | no       |         | last tenant used |
| `impersonating_user_id`    | text        | no       |         |                  |
| `impersonation_tenant_id`  | uuid        | no       |         |                  |
| `impersonation_started_at` | timestamptz | no       |         |                  |
| `impersonation_expires_at` | timestamptz | no       |         |                  |
| `impersonation_reason`     | text        | no       |         |                  |
| `createdAt`                | timestamptz | yes      | `now`   |                  |
| `updatedAt`                | timestamptz | yes      | `now`   |                  |

#### `tenant_users`

Membership: joins a user to a tenant.

| Field             | Type                                     | Required | Default  | Notes                       |
| ----------------- | ---------------------------------------- | -------- | -------- | --------------------------- |
| `id`              | uuid                                     | yes      |          | primary key                 |
| `tenant_id`       | uuid                                     | yes      |          |                             |
| `user_id`         | text                                     | yes      |          | to `user`                   |
| `display_name`    | text                                     | no       |          |                             |
| `locale_override` | text                                     | no       |          | must be an enabled language |
| `status`          | one of: `active`, `invited`, `suspended` | yes      | `active` |                             |
| `invited_at`      | timestamptz                              | no       |          |                             |
| `invited_by`      | text                                     | no       |          |                             |
| `joined_at`       | timestamptz                              | no       |          |                             |
| `removed_at`      | timestamptz                              | no       |          | set when access is removed  |

Also has `created_at` and `updated_at`.

### Access

#### `roles`

A named set of permissions in one tenant.

| Field                 | Type    | Required | Default | Notes                                                             |
| --------------------- | ------- | -------- | ------- | ----------------------------------------------------------------- |
| `id`                  | uuid    | yes      |         | primary key                                                       |
| `tenant_id`           | uuid    | yes      |         |                                                                   |
| `key`                 | text    | yes      |         | unique per tenant                                                 |
| `name`                | text    | yes      |         |                                                                   |
| `description`         | text    | no       |         |                                                                   |
| `is_built_in`         | boolean | yes      | `false` |                                                                   |
| `permissions`         | jsonb   | yes      | `[]`    | list of permission keys                                           |
| `removed_permissions` | jsonb   | yes      | `[]`    | default permissions an administrator removed from a built-in role |

Also has `created_at` and `updated_at`.

#### `role_assignments`

Gives a role to a member, with a scope.

| Field            | Type  | Required | Default | Notes                                      |
| ---------------- | ----- | -------- | ------- | ------------------------------------------ |
| `id`             | uuid  | yes      |         | primary key                                |
| `tenant_id`      | uuid  | yes      |         |                                            |
| `tenant_user_id` | uuid  | yes      |         | to `tenant_users`                          |
| `role_id`        | uuid  | yes      |         | to `roles`                                 |
| `scope`          | jsonb | yes      |         | tenant, sites, team, people, crews or self |

Also has `created_at` and `updated_at`.

#### `user_permission_overrides`

Adds or removes one permission for one member.

| Field            | Type                    | Required | Default | Notes       |
| ---------------- | ----------------------- | -------- | ------- | ----------- |
| `id`             | uuid                    | yes      |         | primary key |
| `tenant_id`      | uuid                    | yes      |         |             |
| `tenant_user_id` | uuid                    | yes      |         |             |
| `permission`     | text                    | yes      |         |             |
| `effect`         | one of: `grant`, `deny` | yes      |         | deny wins   |

Also has `created_at` and `updated_at`.

### People and places

#### `people`

Everyone the tenant tracks, with or without a login.

| Field                     | Type                                       | Required | Default  | Notes                           |
| ------------------------- | ------------------------------------------ | -------- | -------- | ------------------------------- |
| `id`                      | uuid                                       | yes      |          | primary key                     |
| `tenant_id`               | uuid                                       | yes      |          |                                 |
| `user_id`                 | text                                       | no       |          | set when the person has a login |
| `employee_no`             | text                                       | no       |          |                                 |
| `external_employee_id`    | text                                       | no       |          |                                 |
| `first_name`              | text                                       | yes      |          |                                 |
| `last_name`               | text                                       | yes      |          |                                 |
| `formal_name`             | text                                       | no       |          |                                 |
| `date_of_birth`           | date                                       | no       |          |                                 |
| `hire_date`               | date                                       | no       |          |                                 |
| `termination_date`        | date                                       | no       |          |                                 |
| `department_id`           | uuid                                       | no       |          |                                 |
| `trade_id`                | uuid                                       | no       |          |                                 |
| `crew_id`                 | uuid                                       | no       |          | one crew                        |
| `location_org_unit_id`    | uuid                                       | no       |          |                                 |
| `email`                   | text                                       | no       |          |                                 |
| `phone`                   | text                                       | no       |          |                                 |
| `photo_attachment_id`     | uuid                                       | no       |          |                                 |
| `manager_person_id`       | uuid                                       | no       |          | to `people`                     |
| `signature_attachment_id` | uuid                                       | no       |          |                                 |
| `emergency_contact_name`  | text                                       | no       |          |                                 |
| `emergency_contact_phone` | text                                       | no       |          |                                 |
| `badge_token`             | text                                       | no       |          | public badge link, sealed       |
| `badge_token_hash`        | text                                       | no       |          | SHA-256 of the link token       |
| `notes`                   | text                                       | no       |          |                                 |
| `status`                  | one of: `active`, `inactive`, `terminated` | yes      | `active` |                                 |
| `group_ids`               | jsonb                                      | yes      | `[]`     |                                 |
| `title_ids`               | jsonb                                      | yes      | `[]`     |                                 |
| `metadata`                | jsonb                                      | yes      | `{}`     | custom fields                   |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `org_units`

The customer, project, site and area tree.

| Field               | Type                                          | Required | Default | Notes          |
| ------------------- | --------------------------------------------- | -------- | ------- | -------------- |
| `id`                | uuid                                          | yes      |         | primary key    |
| `tenant_id`         | uuid                                          | yes      |         |                |
| `parent_id`         | uuid                                          | no       |         | to `org_units` |
| `level`             | one of: `customer`, `project`, `site`, `area` | yes      |         |                |
| `name`              | text                                          | yes      |         |                |
| `code`              | text                                          | no       |         |                |
| `lat`               | double                                        | no       |         |                |
| `lng`               | double                                        | no       |         |                |
| `geofence_meters`   | integer                                       | no       |         |                |
| `is_equipment_base` | boolean                                       | yes      | `false` |                |
| `address`           | jsonb                                         | no       |         |                |
| `metadata`          | jsonb                                         | yes      | `{}`    |                |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

### Safety records

#### `incidents`

One incident report and its investigation.

| Field                                  | Type                                                                                              | Required | Default    | Notes                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- | -------- | ---------- | ----------------------------- |
| `id`                                   | uuid                                                                                              | yes      |            | primary key                   |
| `tenant_id`                            | uuid                                                                                              | yes      |            |                               |
| `reference`                            | text                                                                                              | yes      |            | numbered per tenant           |
| `flow_execution_key`                   | text                                                                                              | no       |            |                               |
| `type`                                 | one of: `injury`, `illness`, `near_miss`, `property_damage`, `environmental`, `security`, `other` | yes      |            |                               |
| `severity`                             | one of: `first_aid_only`, `medical_aid`, `lost_time`, `fatality`, `no_injury`                     | yes      |            |                               |
| `status`                               | one of: `reported`, `under_investigation`, `pending_review`, `closed`, `reopened`                 | yes      | `reported` |                               |
| `is_draft`                             | boolean                                                                                           | yes      | `false`    | true until submitted          |
| `title`                                | text                                                                                              | yes      |            |                               |
| `description`                          | text                                                                                              | no       |            |                               |
| `occurred_at`                          | timestamptz                                                                                       | yes      |            |                               |
| `reported_at`                          | timestamptz                                                                                       | yes      | `now`      |                               |
| `site_org_unit_id`                     | uuid                                                                                              | no       |            | to `org_units`                |
| `location`                             | text                                                                                              | no       |            |                               |
| `weather`                              | text                                                                                              | no       |            |                               |
| `department_id`                        | uuid                                                                                              | no       |            |                               |
| `reported_by_tenant_user_id`           | uuid                                                                                              | no       |            | the owner                     |
| `supervisor_person_id`                 | uuid                                                                                              | no       |            |                               |
| `foreman_text`                         | text                                                                                              | no       |            |                               |
| `external_people_involved`             | text                                                                                              | no       |            |                               |
| `witnesses`                            | text                                                                                              | no       |            |                               |
| `events_leading_up`                    | text                                                                                              | no       |            |                               |
| `immediate_action_taken`               | text                                                                                              | no       |            |                               |
| `ppe_worn`                             | text                                                                                              | no       |            |                               |
| `critical_injury`                      | boolean                                                                                           | yes      | `false`    |                               |
| `ministry_of_labour_notified`          | boolean                                                                                           | yes      | `false`    |                               |
| `first_aid_provider`                   | text                                                                                              | no       |            |                               |
| `first_aid_given`                      | boolean                                                                                           | yes      | `false`    |                               |
| `first_aid_notes`                      | text                                                                                              | no       |            |                               |
| `medical_attention_received`           | boolean                                                                                           | yes      | `false`    |                               |
| `treated_in_city`                      | text                                                                                              | no       |            |                               |
| `transportation`                       | text                                                                                              | no       |            |                               |
| `ems_called`                           | boolean                                                                                           | yes      | `false`    |                               |
| `ems_arrived_at`                       | timestamptz                                                                                       | no       |            |                               |
| `hospital_name`                        | text                                                                                              | no       |            |                               |
| `hospital_arrived_at`                  | timestamptz                                                                                       | no       |            |                               |
| `discharged_at`                        | timestamptz                                                                                       | no       |            |                               |
| `attending_physician`                  | text                                                                                              | no       |            |                               |
| `mol_notified_at`                      | timestamptz                                                                                       | no       |            |                               |
| `mol_report_number`                    | text                                                                                              | no       |            |                               |
| `lost_time`                            | boolean                                                                                           | yes      | `false`    |                               |
| `lost_time_first_day`                  | date                                                                                              | no       |            |                               |
| `lost_time_last_day`                   | date                                                                                              | no       |            |                               |
| `lost_time_days`                       | integer                                                                                           | no       |            |                               |
| `modified_duty`                        | boolean                                                                                           | yes      | `false`    |                               |
| `modified_duty_first_day`              | date                                                                                              | no       |            |                               |
| `modified_duty_last_day`               | date                                                                                              | no       |            |                               |
| `modified_duty_days`                   | integer                                                                                           | no       |            |                               |
| `externally_reportable`                | boolean                                                                                           | yes      | `false`    |                               |
| `actual_severity`                      | integer                                                                                           | no       |            |                               |
| `potential_severity`                   | integer                                                                                           | no       |            |                               |
| `process_experience`                   | integer                                                                                           | no       |            |                               |
| `experience_person_name`               | text                                                                                              | no       |            |                               |
| `crew_response`                        | integer                                                                                           | no       |            |                               |
| `site_conditions`                      | integer                                                                                           | no       |            |                               |
| `severity_rating`                      | integer                                                                                           | no       |            |                               |
| `damage_estimate`                      | numeric                                                                                           | no       |            |                               |
| `police_notified`                      | boolean                                                                                           | yes      | `false`    |                               |
| `police_report_number`                 | text                                                                                              | no       |            |                               |
| `insurance_claim_number`               | text                                                                                              | no       |            |                               |
| `classification_id`                    | uuid                                                                                              | no       |            | to `incident_classifications` |
| `root_cause`                           | text                                                                                              | no       |            |                               |
| `contributing_factors`                 | jsonb                                                                                             | yes      | `[]`       |                               |
| `assigned_investigator_tenant_user_id` | uuid                                                                                              | no       |            |                               |
| `in_progress`                          | boolean                                                                                           | yes      | `true`     |                               |
| `locked`                               | boolean                                                                                           | yes      | `false`    | true while closed             |
| `closed_at`                            | timestamptz                                                                                       | no       |            |                               |
| `closed_by_tenant_user_id`             | uuid                                                                                              | no       |            |                               |
| `source_form_response_id`              | uuid                                                                                              | no       |            | set when a form created it    |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `corrective_actions`

One action with an owner and a due date.

| Field                        | Type                                                                                   | Required | Default  | Notes               |
| ---------------------------- | -------------------------------------------------------------------------------------- | -------- | -------- | ------------------- |
| `id`                         | uuid                                                                                   | yes      |          | primary key         |
| `tenant_id`                  | uuid                                                                                   | yes      |          |                     |
| `reference`                  | text                                                                                   | yes      |          | numbered per tenant |
| `flow_execution_key`         | text                                                                                   | no       |          |                     |
| `title`                      | text                                                                                   | yes      |          |                     |
| `description`                | text                                                                                   | no       |          |                     |
| `severity`                   | one of: `low`, `medium`, `high`, `critical`                                            | yes      | `medium` |                     |
| `status`                     | one of: `open`, `in_progress`, `pending_verification`, `closed`, `cancelled`           | yes      | `open`   |                     |
| `assigned_by_tenant_user_id` | uuid                                                                                   | no       |          |                     |
| `owner_tenant_user_id`       | uuid                                                                                   | no       |          | responsible member  |
| `site_org_unit_id`           | uuid                                                                                   | no       |          |                     |
| `assigned_on`                | date                                                                                   | no       |          |                     |
| `due_on`                     | date                                                                                   | no       |          |                     |
| `root_cause`                 | text                                                                                   | no       |          |                     |
| `action_taken`               | text                                                                                   | no       |          |                     |
| `source`                     | one of: `inspection`, `incident`, `near_miss`, `observation`, `audit`, `jsha`, `other` | no       |          |                     |
| `source_entity_type`         | text                                                                                   | no       |          |                     |
| `source_entity_id`           | uuid                                                                                   | no       |          | record it came from |
| `source_form_response_id`    | uuid                                                                                   | no       |          |                     |
| `verification_required`      | boolean                                                                                | yes      | `false`  |                     |
| `verification_notes`         | text                                                                                   | no       |          |                     |
| `verified_by_tenant_user_id` | uuid                                                                                   | no       |          |                     |
| `verified_at`                | timestamptz                                                                            | no       |          |                     |
| `cost_impact`                | numeric                                                                                | no       |          |                     |
| `closed_at`                  | timestamptz                                                                            | no       |          |                     |
| `locked`                     | boolean                                                                                | yes      | `false`  |                     |
| `metadata`                   | jsonb                                                                                  | yes      | `{}`     |                     |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `hazid_assessments`

One hazard assessment. Tasks, hazards, PPE, questions, photos and signatures are in child tables.

| Field                        | Type                                      | Required | Default   | Notes                           |
| ---------------------------- | ----------------------------------------- | -------- | --------- | ------------------------------- |
| `id`                         | uuid                                      | yes      |           | primary key                     |
| `tenant_id`                  | uuid                                      | yes      |           |                                 |
| `reference`                  | text                                      | yes      |           |                                 |
| `occurred_at`                | timestamptz                               | yes      |           |                                 |
| `site_org_unit_id`           | uuid                                      | no       |           |                                 |
| `location_on_site`           | text                                      | no       |           |                                 |
| `project_org_unit_id`        | uuid                                      | no       |           |                                 |
| `supervisor_tenant_user_id`  | uuid                                      | no       |           |                                 |
| `supervisor_person_id`       | uuid                                      | no       |           |                                 |
| `reported_by_tenant_user_id` | uuid                                      | no       |           | the owner                       |
| `assessment_type_id`         | uuid                                      | no       |           |                                 |
| `job_scope`                  | text                                      | no       |           |                                 |
| `signing_revision`           | integer                                   | yes      | `1`       | goes up when signatures restart |
| `signing_frozen_at`          | timestamptz                               | no       |           |                                 |
| `in_progress`                | boolean                                   | yes      | `true`    |                                 |
| `locked`                     | boolean                                   | yes      | `false`   |                                 |
| `locked_at`                  | timestamptz                               | no       |           |                                 |
| `locked_by_tenant_user_id`   | uuid                                      | no       |           |                                 |
| `review_status`              | one of: `pending`, `approved`, `rejected` | yes      | `pending` |                                 |
| `reviewed_at`                | timestamptz                               | no       |           |                                 |
| `reviewed_by_tenant_user_id` | uuid                                      | no       |           |                                 |
| `review_note`                | text                                      | no       |           |                                 |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `inspection_records`

One completed or running site inspection. Answers are in `inspection_record_criteria`.

| Field                              | Type                                                  | Required | Default | Notes                 |
| ---------------------------------- | ----------------------------------------------------- | -------- | ------- | --------------------- |
| `id`                               | uuid                                                  | yes      |         | primary key           |
| `tenant_id`                        | uuid                                                  | yes      |         |                       |
| `reference`                        | text                                                  | yes      |         |                       |
| `type_id`                          | uuid                                                  | yes      |         | to `inspection_types` |
| `status`                           | one of: `draft`, `in_progress`, `submitted`, `closed` | yes      | `draft` |                       |
| `locked`                           | boolean                                               | yes      | `false` |                       |
| `occurred_at`                      | timestamptz                                           | yes      |         |                       |
| `site_org_unit_id`                 | uuid                                                  | no       |         |                       |
| `location_on_site`                 | text                                                  | no       |         |                       |
| `inspector_tenant_user_id`         | uuid                                                  | no       |         | the owner             |
| `supervisor_tenant_user_id`        | uuid                                                  | no       |         |                       |
| `foreman_person_ids`               | jsonb                                                 | yes      | `[]`    |                       |
| `foreman_text`                     | text                                                  | no       |         |                       |
| `customer_org_unit_id`             | uuid                                                  | no       |         |                       |
| `customer_contact_person_id`       | uuid                                                  | no       |         |                       |
| `customer_contact_name`            | text                                                  | no       |         |                       |
| `customer_signature_attachment_id` | uuid                                                  | no       |         |                       |
| `customer_signer_name`             | text                                                  | no       |         |                       |
| `customer_signed_at`               | timestamptz                                           | no       |         |                       |
| `notes`                            | text                                                  | no       |         |                       |
| `submitted_at`                     | timestamptz                                           | no       |         |                       |
| `submitted_by_tenant_user_id`      | uuid                                                  | no       |         |                       |
| `closed_at`                        | timestamptz                                           | no       |         |                       |
| `closed_by_tenant_user_id`         | uuid                                                  | no       |         |                       |
| `metadata`                         | jsonb                                                 | yes      | `{}`    |                       |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `journal_entries`

One dated field log.

| Field                       | Type                                     | Required | Default  | Notes       |
| --------------------------- | ---------------------------------------- | -------- | -------- | ----------- |
| `id`                        | uuid                                     | yes      |          | primary key |
| `tenant_id`                 | uuid                                     | yes      |          |             |
| `reference`                 | text                                     | yes      |          |             |
| `person_id`                 | uuid                                     | no       |          | the author  |
| `supervisor_person_id`      | uuid                                     | no       |          |             |
| `created_by_tenant_user_id` | uuid                                     | no       |          |             |
| `entry_date`                | date                                     | yes      |          |             |
| `site_org_unit_id`          | uuid                                     | no       |          |             |
| `definition`                | one of: `worker`, `supervisor`           | yes      | `worker` |             |
| `title`                     | text                                     | no       |          |             |
| `body_html`                 | text                                     | no       |          |             |
| `body_text`                 | text                                     | no       |          |             |
| `summary`                   | text                                     | no       |          |             |
| `status`                    | one of: `draft`, `submitted`, `archived` | yes      | `draft`  |             |
| `weather`                   | jsonb                                    | no       |          |             |
| `geo`                       | jsonb                                    | no       |          |             |
| `tags_cache`                | jsonb                                    | yes      | `[]`     |             |
| `ai_meta`                   | jsonb                                    | yes      | `{}`     |             |
| `metadata`                  | jsonb                                    | yes      | `{}`     |             |
| `search_vector`             | tsvector                                 | no       |          |             |
| `submitted_at`              | timestamptz                              | no       |          |             |
| `locked_at`                 | timestamptz                              | no       |          |             |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

### Forms

#### `form_templates`

One Builder app.

| Field             | Type                                                          | Required | Default | Notes                            |
| ----------------- | ------------------------------------------------------------- | -------- | ------- | -------------------------------- |
| `id`              | uuid                                                          | yes      |         | primary key                      |
| `tenant_id`       | uuid                                                          | yes      |         |                                  |
| `key`             | text                                                          | yes      |         | stable name, such as `lift-plan` |
| `name`            | text                                                          | yes      |         |                                  |
| `category`        | text                                                          | no       |         |                                  |
| `description`     | text                                                          | no       |         |                                  |
| `status`          | one of: `draft`, `published`, `archived`                      | yes      | `draft` |                                  |
| `kind`            | one of: `form`, `wizard`, `checklist`, `register`, `mini_app` | yes      | `form`  |                                  |
| `icon_key`        | text                                                          | no       |         |                                  |
| `allowed_roles`   | jsonb                                                         | no       |         | limits who can open the app      |
| `module_binding`  | text                                                          | no       |         |                                  |
| `email_on_submit` | boolean                                                       | yes      | `false` |                                  |
| `surface_as_tool` | boolean                                                       | yes      | `false` | also list under Tools            |
| `record_config`   | jsonb                                                         | no       |         |                                  |
| `created_by`      | text                                                          | no       |         |                                  |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `form_template_versions`

One version of a Builder app.

| Field          | Type        | Required | Default | Notes                               |
| -------------- | ----------- | -------- | ------- | ----------------------------------- |
| `id`           | uuid        | yes      |         | primary key                         |
| `tenant_id`    | uuid        | yes      |         |                                     |
| `template_id`  | uuid        | yes      |         |                                     |
| `version`      | integer     | yes      |         |                                     |
| `schema`       | jsonb       | yes      |         | the form definition                 |
| `changelog`    | text        | no       |         |                                     |
| `published_at` | timestamptz | no       |         | a published version does not change |
| `published_by` | text        | no       |         |                                     |

Also has `created_at` and `updated_at`.

#### `form_responses`

One filled form. It also holds the timers of a monitored session.

| Field                        | Type                                                                                            | Required | Default   | Notes                        |
| ---------------------------- | ----------------------------------------------------------------------------------------------- | -------- | --------- | ---------------------------- |
| `id`                         | uuid                                                                                            | yes      |           | primary key                  |
| `tenant_id`                  | uuid                                                                                            | yes      |           |                              |
| `template_id`                | uuid                                                                                            | yes      |           |                              |
| `template_version_id`        | uuid                                                                                            | yes      |           |                              |
| `compliance_obligation_id`   | uuid                                                                                            | no       |           |                              |
| `flow_execution_key`         | text                                                                                            | no       |           |                              |
| `capture_mode`               | one of: `digital`, `external`                                                                   | yes      | `digital` |                              |
| `external_reference`         | text                                                                                            | no       |           |                              |
| `external_issuer`            | text                                                                                            | no       |           |                              |
| `external_notes`             | text                                                                                            | no       |           |                              |
| `status`                     | one of: `draft`, `in_progress`, `submitted`, `in_review`, `closed`, `rejected`, `non_compliant` | yes      | `draft`   |                              |
| `current_step`               | text                                                                                            | no       |           |                              |
| `site_org_unit_id`           | uuid                                                                                            | no       |           |                              |
| `subject_person_id`          | uuid                                                                                            | no       |           |                              |
| `submitted_by`               | uuid                                                                                            | no       |           | the owner, to `tenant_users` |
| `submitted_at`               | timestamptz                                                                                     | no       |           |                              |
| `closed_at`                  | timestamptz                                                                                     | no       |           |                              |
| `locked`                     | boolean                                                                                         | yes      | `false`   |                              |
| `locked_at`                  | timestamptz                                                                                     | no       |           |                              |
| `locked_by_tenant_user_id`   | uuid                                                                                            | no       |           |                              |
| `data`                       | jsonb                                                                                           | yes      | `{}`      | submitted answers            |
| `draft_data`                 | jsonb                                                                                           | no       |           | unsent guided-fill copy      |
| `draft_updated_at`           | timestamptz                                                                                     | no       |           |                              |
| `draft_step_index`           | integer                                                                                         | no       |           |                              |
| `source_entity_type`         | text                                                                                            | no       |           |                              |
| `source_entity_id`           | uuid                                                                                            | no       |           | record that opened the form  |
| `compliance_score`           | numeric                                                                                         | no       |           |                              |
| `compliance_status`          | one of: `compliant`, `non_compliant`, `pending_review`                                          | no       |           |                              |
| `pdf_attachment_id`          | uuid                                                                                            | no       |           |                              |
| `workflow_state`             | jsonb                                                                                           | no       | `null`    |                              |
| `monitor_status`             | one of: `active`, `completed`, `missed`, `escalated`, `cancelled`                               | no       |           | only for monitored sessions  |
| `monitor_flow_execution_key` | text                                                                                            | no       |           |                              |
| `checkin_interval_minutes`   | integer                                                                                         | no       |           |                              |
| `grace_period_minutes`       | integer                                                                                         | no       |           |                              |
| `monitor_require_geo`        | boolean                                                                                         | yes      | `false`   |                              |
| `expected_end_at`            | timestamptz                                                                                     | no       |           |                              |
| `next_checkin_due_at`        | timestamptz                                                                                     | no       |           |                              |
| `last_checkin_at`            | timestamptz                                                                                     | no       |           |                              |
| `escalated_at`               | timestamptz                                                                                     | no       |           |                              |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

### Compliance, training and documents

#### `compliance_obligations`

One requirement. The audience is in `compliance_audience`.

| Field                       | Type                                                                                                                                                                                      | Required | Default  | Notes             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------- | ----------------- |
| `id`                        | uuid                                                                                                                                                                                      | yes      |          | primary key       |
| `tenant_id`                 | uuid                                                                                                                                                                                      | yes      |          |                   |
| `source_module`             | one of: `inspection`, `document`, `training`, `form`, `journal`, `cert_requirement`, `skill_requirement`, `ppe_inspection`, `job_title_signoff`, `corrective_action`, `hazard_assessment` | yes      |          |                   |
| `subject_kind`              | one of: `per_person`, `per_record`, `per_task`                                                                                                                                            | yes      |          |                   |
| `title`                     | text                                                                                                                                                                                      | yes      |          |                   |
| `notes`                     | text                                                                                                                                                                                      | no       |          |                   |
| `worker_type`               | text                                                                                                                                                                                      | yes      | `all`    |                   |
| `status`                    | one of: `active`, `paused`, `archived`                                                                                                                                                    | yes      | `active` |                   |
| `target_ref`                | jsonb                                                                                                                                                                                     | yes      | `{}`     | what must be done |
| `recurrence`                | jsonb                                                                                                                                                                                     | yes      |          | rule details      |
| `recurrence_kind`           | one of: `one_time`, `frequency`, `cron`, `expiry`, `event`                                                                                                                                | yes      |          |                   |
| `last_scanned_at`           | timestamptz                                                                                                                                                                               | no       |          |                   |
| `next_due_at`               | timestamptz                                                                                                                                                                               | no       |          |                   |
| `source_key`                | text                                                                                                                                                                                      | no       |          |                   |
| `source_id`                 | uuid                                                                                                                                                                                      | no       |          |                   |
| `created_by_tenant_user_id` | uuid                                                                                                                                                                                      | no       |          |                   |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `compliance_status`

The current result for one subject of an obligation.

| Field           | Type                                                                                                       | Required | Default   | Notes                      |
| --------------- | ---------------------------------------------------------------------------------------------------------- | -------- | --------- | -------------------------- |
| `id`            | uuid                                                                                                       | yes      |           | primary key                |
| `tenant_id`     | uuid                                                                                                       | yes      |           |                            |
| `obligation_id` | uuid                                                                                                       | yes      |           |                            |
| `person_id`     | uuid                                                                                                       | no       |           |                            |
| `subject_ref`   | jsonb                                                                                                      | no       |           | for records and tasks      |
| `subject_key`   | text                                                                                                       | yes      |           | unique with the obligation |
| `period_start`  | date                                                                                                       | no       |           |                            |
| `period_end`    | date                                                                                                       | no       |           |                            |
| `due_on`        | date                                                                                                       | no       |           |                            |
| `status`        | one of: `pending`, `booked`, `in_progress`, `completed`, `overdue`, `expiring`, `waived`, `not_applicable` | yes      | `pending` |                            |
| `completed_on`  | date                                                                                                       | no       |           |                            |
| `count`         | integer                                                                                                    | yes      | `0`       |                            |
| `expected`      | integer                                                                                                    | yes      | `0`       |                            |
| `percent`       | integer                                                                                                    | yes      | `0`       |                            |
| `source_ref`    | jsonb                                                                                                      | no       |           |                            |
| `computed_at`   | timestamptz                                                                                                | yes      | `now`     |                            |

Also has `created_at` and `updated_at`.

#### `training_records`

One completed course for one person.

| Field                       | Type                                                                      | Required | Default | Notes            |
| --------------------------- | ------------------------------------------------------------------------- | -------- | ------- | ---------------- |
| `id`                        | uuid                                                                      | yes      |         | primary key      |
| `tenant_id`                 | uuid                                                                      | yes      |         |                  |
| `person_id`                 | uuid                                                                      | no       |         |                  |
| `course_id`                 | uuid                                                                      | no       |         |                  |
| `source`                    | one of: `class`, `self_paced`, `evaluator`, `external_upload`, `migrated` | yes      |         |                  |
| `class_id`                  | uuid                                                                      | no       |         |                  |
| `score`                     | integer                                                                   | no       |         |                  |
| `grade`                     | integer                                                                   | no       |         |                  |
| `completed_on`              | date                                                                      | yes      |         |                  |
| `expires_on`                | date                                                                      | no       |         | drives reminders |
| `instructor`                | text                                                                      | no       |         |                  |
| `evaluator_person_id`       | uuid                                                                      | no       |         |                  |
| `certificate_type`          | text                                                                      | no       |         |                  |
| `certificate_attachment_id` | uuid                                                                      | no       |         |                  |
| `issued_by_tenant_user_id`  | uuid                                                                      | no       |         |                  |
| `details`                   | text                                                                      | no       |         |                  |
| `notes`                     | text                                                                      | no       |         |                  |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `documents`

One controlled document.

| Field                     | Type                                                     | Required | Default | Notes                |
| ------------------------- | -------------------------------------------------------- | -------- | ------- | -------------------- |
| `id`                      | uuid                                                     | yes      |         | primary key          |
| `tenant_id`               | uuid                                                     | yes      |         |                      |
| `key`                     | text                                                     | yes      |         | stable document code |
| `title`                   | text                                                     | yes      |         |                      |
| `description`             | text                                                     | no       |         |                      |
| `type_id`                 | uuid                                                     | no       |         |                      |
| `category_id`             | uuid                                                     | no       |         |                      |
| `status`                  | one of: `draft`, `published`, `archived`, `under_review` | yes      | `draft` |                      |
| `owner_tenant_user_id`    | uuid                                                     | no       |         |                      |
| `review_frequency_months` | integer                                                  | no       |         |                      |
| `next_review_on`          | date                                                     | no       |         |                      |
| `header_issued_on`        | date                                                     | no       |         |                      |
| `header_revised_on`       | date                                                     | no       |         |                      |
| `header_approved_by`      | text                                                     | no       |         |                      |
| `header_version_label`    | text                                                     | no       |         |                      |
| `source_attachment_id`    | uuid                                                     | no       |         |                      |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `document_versions`

One version of a document.

| Field                    | Type        | Required | Default | Notes                       |
| ------------------------ | ----------- | -------- | ------- | --------------------------- |
| `id`                     | uuid        | yes      |         | primary key                 |
| `tenant_id`              | uuid        | yes      |         |                             |
| `document_id`            | uuid        | yes      |         |                             |
| `version`                | numeric     | yes      |         |                             |
| `content_attachment_id`  | uuid        | no       |         |                             |
| `docx_attachment_id`     | uuid        | no       |         |                             |
| `pdf_attachment_id`      | uuid        | no       |         |                             |
| `body_pdf_attachment_id` | uuid        | no       |         |                             |
| `book_pdf_attachment_id` | uuid        | no       |         |                             |
| `control_header`         | jsonb       | no       |         |                             |
| `text_content`           | text        | no       |         |                             |
| `render_status`          | text        | no       |         | state of the PDF conversion |
| `render_error`           | text        | no       |         |                             |
| `published_at`           | timestamptz | no       |         |                             |
| `published_by`           | text        | no       |         |                             |
| `changelog`              | text        | no       |         |                             |

Also has `created_at` and `updated_at`.

### Equipment and PPE

#### `equipment_items`

One piece of equipment.

| Field                         | Type                                                                   | Required | Default      | Notes             |
| ----------------------------- | ---------------------------------------------------------------------- | -------- | ------------ | ----------------- |
| `id`                          | uuid                                                                   | yes      |              | primary key       |
| `tenant_id`                   | uuid                                                                   | yes      |              |                   |
| `type_id`                     | uuid                                                                   | no       |              |                   |
| `category_id`                 | uuid                                                                   | no       |              |                   |
| `department_id`               | uuid                                                                   | no       |              |                   |
| `asset_tag`                   | text                                                                   | yes      |              |                   |
| `serial_number`               | text                                                                   | no       |              |                   |
| `name`                        | text                                                                   | yes      |              |                   |
| `description`                 | text                                                                   | no       |              |                   |
| `notes`                       | text                                                                   | no       |              |                   |
| `qr_token`                    | text                                                                   | yes      |              | used on the label |
| `status`                      | one of: `in_service`, `out_of_service`, `in_repair`, `lost`, `retired` | yes      | `in_service` |                   |
| `is_draft`                    | boolean                                                                | yes      | `false`      | incomplete entry  |
| `manufacturer`                | text                                                                   | no       |              |                   |
| `model`                       | text                                                                   | no       |              |                   |
| `model_year`                  | integer                                                                | no       |              |                   |
| `purchase_date`               | date                                                                   | no       |              |                   |
| `purchase_price`              | numeric                                                                | no       |              |                   |
| `purchase_vendor`             | text                                                                   | no       |              |                   |
| `warranty_expires_on`         | date                                                                   | no       |              |                   |
| `ownership`                   | one of: `owned`, `rented`, `leased`                                    | yes      | `owned`      |                   |
| `rental_provider`             | text                                                                   | no       |              |                   |
| `rental_ends_on`              | date                                                                   | no       |              |                   |
| `vin`                         | text                                                                   | no       |              |                   |
| `license_plate`               | text                                                                   | no       |              |                   |
| `registration_expires_on`     | date                                                                   | no       |              |                   |
| `insurance_expires_on`        | date                                                                   | no       |              |                   |
| `current_hours`               | numeric                                                                | no       |              |                   |
| `current_odometer`            | integer                                                                | no       |              |                   |
| `meters_updated_at`           | timestamptz                                                            | no       |              |                   |
| `fuel_type`                   | text                                                                   | no       |              |                   |
| `power_rating`                | text                                                                   | no       |              |                   |
| `capacity`                    | text                                                                   | no       |              |                   |
| `weight`                      | text                                                                   | no       |              |                   |
| `dimensions`                  | text                                                                   | no       |              |                   |
| `current_site_org_unit_id`    | uuid                                                                   | no       |              |                   |
| `current_holder_person_id`    | uuid                                                                   | no       |              |                   |
| `photo_attachment_id`         | uuid                                                                   | no       |              |                   |
| `manual_attachment_id`        | uuid                                                                   | no       |              |                   |
| `requires_pre_use_inspection` | boolean                                                                | yes      | `false`      |                   |
| `pre_use_inspection_type_id`  | uuid                                                                   | no       |              |                   |
| `last_pre_use_inspection_at`  | timestamptz                                                            | no       |              |                   |
| `is_missing`                  | boolean                                                                | yes      | `false`      |                   |
| `last_seen_at`                | timestamptz                                                            | no       |              |                   |
| `last_seen_site_org_unit_id`  | uuid                                                                   | no       |              |                   |
| `last_seen_holder_person_id`  | uuid                                                                   | no       |              |                   |
| `missing_reported_at`         | timestamptz                                                            | no       |              |                   |
| `missing_reported_by`         | text                                                                   | no       |              |                   |
| `missing_last_seen_at`        | date                                                                   | no       |              |                   |
| `missing_last_seen_location`  | text                                                                   | no       |              |                   |
| `missing_notes`               | text                                                                   | no       |              |                   |
| `missing_found_at`            | timestamptz                                                            | no       |              |                   |
| `bulk_qr_token`               | text                                                                   | no       |              |                   |
| `bulk_qr_generated_at`        | timestamptz                                                            | no       |              |                   |
| `is_available_for_checkout`   | boolean                                                                | yes      | `true`       |                   |
| `metadata`                    | jsonb                                                                  | yes      | `{}`         |                   |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

#### `ppe_items`

One piece of PPE.

| Field                              | Type                                                                               | Required | Default    | Notes       |
| ---------------------------------- | ---------------------------------------------------------------------------------- | -------- | ---------- | ----------- |
| `id`                               | uuid                                                                               | yes      |            | primary key |
| `tenant_id`                        | uuid                                                                               | yes      |            |             |
| `type_id`                          | uuid                                                                               | yes      |            |             |
| `serial_number`                    | text                                                                               | no       |            |             |
| `size`                             | text                                                                               | no       |            |             |
| `status`                           | one of: `in_stock`, `issued`, `returned`, `out_of_service`, `discarded`, `expired` | yes      | `in_stock` |             |
| `is_draft`                         | boolean                                                                            | yes      | `false`    |             |
| `current_holder_person_id`         | uuid                                                                               | no       |            | to `people` |
| `purchase_date`                    | date                                                                               | no       |            |             |
| `expires_on`                       | date                                                                               | no       |            |             |
| `notes`                            | text                                                                               | no       |            |             |
| `last_inspection_on`               | date                                                                               | no       |            |             |
| `next_inspection_due`              | date                                                                               | no       |            |             |
| `last_annual_inspection_on`        | date                                                                               | no       |            |             |
| `next_annual_inspection_due`       | date                                                                               | no       |            |             |
| `status_changed_at`                | timestamptz                                                                        | no       |            |             |
| `status_changed_by_tenant_user_id` | uuid                                                                               | no       |            |             |
| `metadata`                         | jsonb                                                                              | yes      | `{}`       |             |

Also has `created_at` and `updated_at`, plus `deleted_at` (empty until the row is soft-deleted).

### Files, history and events

#### `attachments`

One stored file. The file itself is in private S3 storage.

| Field                  | Type                                                                | Required | Default | Notes                             |
| ---------------------- | ------------------------------------------------------------------- | -------- | ------- | --------------------------------- |
| `id`                   | uuid                                                                | yes      |         | primary key                       |
| `tenant_id`            | uuid                                                                | yes      |         |                                   |
| `uploaded_by`          | text                                                                | no       |         |                                   |
| `kind`                 | one of: `image`, `document`, `video`, `audio`, `signature`, `other` | yes      |         |                                   |
| `r2_key`               | text                                                                | yes      |         | object address in private storage |
| `content_type`         | text                                                                | yes      |         |                                   |
| `size_bytes`           | bigint                                                              | yes      |         |                                   |
| `filename`             | text                                                                | yes      |         |                                   |
| `width`                | bigint                                                              | no       |         |                                   |
| `height`               | bigint                                                              | no       |         |                                   |
| `duration_ms`          | bigint                                                              | no       |         |                                   |
| `captured_at`          | timestamptz                                                         | no       |         |                                   |
| `geo_lat`              | double                                                              | no       |         |                                   |
| `geo_lng`              | double                                                              | no       |         |                                   |
| `exif`                 | jsonb                                                               | no       |         |                                   |
| `annotations`          | jsonb                                                               | no       |         |                                   |
| `caption`              | text                                                                | no       |         |                                   |
| `wopi_lock`            | text                                                                | no       |         | Collabora edit lock               |
| `wopi_lock_expires_at` | timestamptz                                                         | no       |         |                                   |
| `wopi_save_ticket`     | bigint                                                              | yes      | `0`     |                                   |
| `wopi_applied_ticket`  | bigint                                                              | yes      | `0`     |                                   |

Also has `created_at` and `updated_at`.

#### `audit_log`

One recorded change.

| Field              | Type        | Required | Default | Notes                   |
| ------------------ | ----------- | -------- | ------- | ----------------------- |
| `id`               | uuid        | yes      |         | primary key             |
| `tenant_id`        | uuid        | yes      |         |                         |
| `actor_user_id`    | text        | no       |         |                         |
| `actor_ip`         | text        | no       |         |                         |
| `actor_user_agent` | text        | no       |         |                         |
| `entity_type`      | text        | yes      |         |                         |
| `entity_id`        | uuid        | no       |         |                         |
| `action`           | text        | yes      |         |                         |
| `dedup_key`        | text        | no       |         | prevents double entries |
| `summary`          | text        | no       |         |                         |
| `before`           | jsonb       | no       |         | changed values before   |
| `after`            | jsonb       | no       |         | changed values after    |
| `metadata`         | jsonb       | yes      | `{}`    |                         |
| `occurred_at`      | timestamptz | yes      | `now`   |                         |

#### `api_keys`

One key for the REST API.

| Field                  | Type        | Required | Default | Notes                        |
| ---------------------- | ----------- | -------- | ------- | ---------------------------- |
| `id`                   | uuid        | yes      |         | primary key                  |
| `tenant_id`            | uuid        | yes      |         |                              |
| `name`                 | text        | yes      |         |                              |
| `key_hash`             | text        | yes      |         | the key itself is not stored |
| `prefix`               | text        | yes      |         |                              |
| `permissions`          | jsonb       | yes      | `[]`    |                              |
| `builder_template_ids` | jsonb       | yes      | `[]`    | Builder apps the key may use |
| `created_by`           | text        | no       |         |                              |
| `last_used_at`         | timestamptz | no       |         |                              |
| `expires_at`           | timestamptz | no       |         |                              |
| `revoked_at`           | timestamptz | no       |         |                              |

Also has `created_at` and `updated_at`.

#### `domain_event_outbox`

One change waiting to be announced.

| Field                       | Type                                                      | Required | Default   | Notes             |
| --------------------------- | --------------------------------------------------------- | -------- | --------- | ----------------- |
| `id`                        | uuid                                                      | yes      |           | primary key       |
| `tenant_id`                 | uuid                                                      | yes      |           |                   |
| `event_type`                | text                                                      | yes      |           |                   |
| `subject_id`                | uuid                                                      | yes      |           |                   |
| `dedup_key`                 | text                                                      | yes      |           | unique per tenant |
| `payload`                   | jsonb                                                     | yes      |           |                   |
| `status`                    | one of: `pending`, `publishing`, `published`, `cancelled` | yes      | `pending` |                   |
| `attempts`                  | integer                                                   | yes      | `0`       |                   |
| `available_at`              | timestamptz                                               | yes      | `now`     |                   |
| `claimed_at`                | timestamptz                                               | no       |           |                   |
| `notification_published_at` | timestamptz                                               | no       |           |                   |
| `integration_published_at`  | timestamptz                                               | no       |           |                   |
| `web_published_at`          | timestamptz                                               | no       |           |                   |
| `published_at`              | timestamptz                                               | no       |           |                   |
| `last_error`                | text                                                      | no       |           |                   |

Also has `created_at` and `updated_at`.

### All other tables

| Domain                         | Other tables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Purpose                                                                                             | Files in `packages/db/src/schema`                                                                                                                                                                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Login                          | `account`, `verification`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | OAuth and password accounts, one-time tokens                                                        | `core.ts`                                                                                                                                                                                                                                                          |
| AI assistant and briefs        | `ai_conversations`, `ai_messages`, `ai_conversation_shares`, `briefs`, `brief_schedules`, `brief_runs`, `brief_run_deliveries`, `ai_usage_events`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Conversations, sharing, brief definitions, runs, deliveries and AI usage                            | `ai.ts`, `briefs.ts`                                                                                                                                                                                                                                               |
| API                            | `api_idempotency_keys`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Stored results that make repeated API writes safe                                                   | `api-keys.ts`                                                                                                                                                                                                                                                      |
| Files                          | `attachment_upload_reservations`, `storage_object_deletion_outbox`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Upload reservations and the queue of files to remove                                                | `attachments.ts`, `storage-object-deletions.ts`                                                                                                                                                                                                                    |
| Compliance                     | `compliance_audience`, `compliance_audience_joins`, `compliance_dispatches`, `compliance_period_snapshots`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Audiences, joins, sent reminders and past-period results                                            | `compliance.ts`, `compliance-periods.ts`                                                                                                                                                                                                                           |
| Corrective actions             | `ca_photos`, `ca_complete_steps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Photos and completion steps                                                                         | `corrective-actions.ts`                                                                                                                                                                                                                                            |
| Custom fields and data sources | `custom_field_definitions`, `data_sources`, `data_source_rows`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Tenant-defined fields and reference lists                                                           | `custom-fields.ts`, `data-sources.ts`                                                                                                                                                                                                                              |
| Dashboards and Insights        | `user_dashboard_layouts`, `role_dashboard_layouts`, `insight_cards`, `insight_dashboard_pins`, `insight_dashboards`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Personal and role layouts, cards, dashboards and pins                                               | `dashboard-layouts.ts`, `insights.ts`, `insight-dashboards.ts`                                                                                                                                                                                                     |
| Documents                      | `document_acknowledgment_sessions`, `document_acknowledgments`, `document_reviews`, `document_books`, `document_types`, `document_categories`, `document_book_items`, `document_management_reviews`, `document_management_review_documents`                                                                                                                                                                                                                                                                                                                                                                                                                | Types, categories, acknowledgements, reviews, books and management reviews                          | `documents.ts`, `document-types.ts`, `document-books.ts`, `document-management-reviews.ts`                                                                                                                                                                         |
| Events                         | `domain_event_effects`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Record of each effect of an event                                                                   | `domain-events.ts`                                                                                                                                                                                                                                                 |
| Messages                       | `email_log`, `sms_log`, `email_templates`, `notifications`, `notification_preferences`, `webpush_subscriptions`, `tenant_notification_policy`, `tenant_notification_settings`                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Delivery logs, templates, inbox, preferences and tenant notification rules                          | `email-log.ts`, `sms-log.ts`, `email-templates.ts`, `notifications.ts`, `tenant-settings.ts`                                                                                                                                                                       |
| Equipment                      | `equipment_categories`, `equipment_types`, `equipment_location_history`, `equipment_work_orders`, `equipment_checkouts`, `equipment_inspection_records`, `equipment_inspection_record_attachments`, `equipment_inspection_record_criteria`, `equipment_inspection_types`, `equipment_inspection_groups`, `equipment_inspection_criteria`, `equipment_log_entries`, `equipment_inspection_schedules`, `equipment_reminders`, `equipment_maintenance_dispatches`, `equipment_meters`, `equipment_service_plans`, `equipment_station_settings`, `equipment_telemetry_assets`, `equipment_telemetry_observations`, `truck_log_entries`, `vehicle_log_settings` | Types, custody, inspections, work orders, meters, service plans, location history and vehicle log   | `equipment.ts`, `equipment-checkin-out.ts`, `equipment-inspection-records.ts`, `equipment-inspection-types.ts`, `equipment-log.ts`, `equipment-maintenance.ts`, `equipment-service.ts`, `equipment-station.ts`, `equipment-telemetry.ts`, `equipment-truck-log.ts` |
| Forms and Flows                | `form_response_checkins`, `form_response_steps`, `form_response_comments`, `form_response_scores`, `form_automations`, `flow_gates`, `form_response_participants`, `form_response_files`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Check-ins, steps, comments, scores, participants, files in answers, automations and approval gates  | `forms.ts`, `forms-participants.ts`, `form-response-files.ts`                                                                                                                                                                                                      |
| Hazard assessments             | `hazid_assessment_tasks`, `hazid_assessment_hazards`, `hazid_assessment_signatures`, `hazid_signing_rounds`, `hazid_assessment_ppe`, `hazid_assessment_questions`, `hazid_assessment_photos`, `hazid_assessment_app_responses`, `hazid_hazard_types`, `hazid_hazards`, `hazid_hazard_sets`, `hazid_tasks`, `hazid_location_tasks`, `hazid_assessment_types`, `hazid_assessment_type_ppe`, `hazid_assessment_type_questions`, `hazid_assessment_type_apps`                                                                                                                                                                                                  | Assessment parts and the hazard, task and type libraries                                            | `hazid-assessments.ts`, `hazid-libraries.ts`                                                                                                                                                                                                                       |
| Incidents                      | `incident_people`, `incident_injuries`, `incident_injury_type_assignments`, `incident_lost_time_events`, `incident_attachments`, `incident_events`, `incident_contributing_factors`, `incident_root_cause_whys`, `incident_preventative_steps`, `incident_classifications`, `incident_injury_types`, `incident_hours_periods`                                                                                                                                                                                                                                                                                                                              | People, injuries, lost time, files, timeline, factors, whys, preventative steps and hours worked    | `incidents.ts`, `incident-classifications.ts`                                                                                                                                                                                                                      |
| Inspections                    | `inspection_types`, `inspection_type_groups`, `inspection_type_criteria`, `inspection_banks`, `inspection_bank_criteria`, `inspection_record_criteria`, `inspection_record_attachments`                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Types, groups, criteria banks, answers and files                                                    | `inspection-types.ts`, `inspection-type-content.ts`, `inspection-bank.ts`, `inspection-record-criteria.ts`, `inspection-records.ts`                                                                                                                                |
| Integrations                   | `tenant_integrations`, `integration_export_log`, `sync_connections`, `sync_crosswalk`, `sync_runs`, `sync_record_changes`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Outbound automations, inbound connections, matching keys, runs and changes                          | `integrations.ts`, `sync.ts`                                                                                                                                                                                                                                       |
| Journals                       | `journal_entry_photos`, `journal_entry_tags`, `journal_tags`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Photos and tags                                                                                     | `journals.ts`                                                                                                                                                                                                                                                      |
| People and places              | `departments`, `trades`, `crews`, `customer_contacts`, `person_groups`, `person_group_memberships`, `person_titles`, `person_title_assignments`, `person_files`, `job_title_tasks`, `job_title_task_acknowledgments`, `person_work_days`, `kiosk_scans`                                                                                                                                                                                                                                                                                                                                                                                                    | Departments, trades, crews, contacts, groups, titles, title tasks, files, work days and kiosk scans | `org.ts`, `locations.ts`, `people-groups.ts`, `people-titles.ts`, `person-files.ts`, `job-title-tasks.ts`, `work-days.ts`, `kiosk-scans.ts`                                                                                                                        |
| Platform                       | `platform_settings`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | One row of installation-wide settings. Global, no RLS                                               | `platform-settings.ts`                                                                                                                                                                                                                                             |
| PPE                            | `ppe_types`, `ppe_issues`, `ppe_inspections`, `ppe_inspection_criteria`, `ppe_inspection_attachments`, `ppe_issue_reports`, `ppe_annual_records`, `ppe_criteria_banks`, `ppe_criteria_bank_criteria`, `ppe_type_criteria_groups`, `ppe_type_inspection_criteria`                                                                                                                                                                                                                                                                                                                                                                                           | Types, issue history, inspections, criteria and damage reports                                      | `ppe.ts`, `ppe-annual-records.ts`, `ppe-criteria-bank.ts`, `ppe-types-criteria.ts`                                                                                                                                                                                 |
| Reports                        | `report_definitions`, `report_schedules`, `report_runs`, `report_run_deliveries`, `pdf_templates`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Definitions, schedules, runs, deliveries and print layouts                                          | `reports.ts`, `pdf-templates.ts`                                                                                                                                                                                                                                   |
| Field tools                    | `safe_distance_records`, `safe_distance_segments`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Safe-distance calculations and pipe segments                                                        | `safe-distance.ts`                                                                                                                                                                                                                                                 |
| Tenant configuration           | `tenant_nav_config`, `reference_counters`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Saved menu and the counters for record numbers                                                      | `tenant-nav.ts`, `reference-counters.ts`                                                                                                                                                                                                                           |
| Training                       | `training_courses`, `training_classes`, `training_class_attendees`, `training_record_files`, `training_certificates`, `training_course_modules`, `training_lessons`, `training_enrollments`, `training_lesson_progress`, `training_content_items`, `training_assessment_types`, `training_assessment_type_questions`, `training_assessments`, `training_assessment_results`, `training_course_files`, `training_extra_fields`, `training_skill_authorities`, `training_skill_types`, `training_skill_assignments`, `training_skill_certificates`, `training_skill_assignment_files`, `training_skill_type_files`                                           | Courses, classes, lessons, enrolment, assessments, certificates, skills and authorities             | `training.ts`, `training-lms.ts`, `training-assessments.ts`, `training-extras.ts`, `training-skills.ts`                                                                                                                                                            |
| User guide                     | `walkthrough_settings`, `walkthrough_progress`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Tour settings and progress                                                                          | `walkthroughs.ts`                                                                                                                                                                                                                                                  |

## Relationships

- One `user` has many `tenant_users`, one for each tenant. A member has many `role_assignments`, with one row for each role.
- A `people` row may link to a `user`. People without a login are normal.
- `org_units` form a tree: customer, project, site, area. Incidents, inspections, journals, equipment and forms point to a unit.
- A person has at most one department, trade and crew, and can have many groups and titles.
- An incident has many people, injuries, lost-time events, files, timeline events, factors, whys and preventative steps.
- A corrective action can point to the record it came from through `source_entity_type` and `source_entity_id`. This link has no foreign key.
- A form template has many versions. A response belongs to one version, so older answers keep their original form.
- An inspection record belongs to a type and has many criteria answers. A hazard assessment works the same way with tasks, hazards, PPE, questions and signatures.
- An obligation has an audience, many sent reminders and one status for each subject.
- A course has many classes and records. A record can have a certificate with a public verification token. Badge and certificate tokens are stored sealed with `DATA_ENCRYPTION_KEY` and found by their SHA-256 hash; web push keys are sealed the same way. `migrate.ts` seals values stored before this.
- An equipment item has a type, a current holder, a current site and a history of checkouts, inspections and work orders.

PostgreSQL does not apply RLS while it checks foreign keys. Links between tenant tables therefore use `(tenant_id, parent_id)` together. The database tests fail if a link uses the parent id alone. Forty-six file columns are covered by `packages/db/src/attachment-integrity.ts`. The reasoning is in [the integrity audit](../TENANT_RELATIONAL_INTEGRITY.md).

## Who owns each record

The tenant owns every business record through `tenant_id`. Inside a tenant, these fields decide what counts as a person's "own" record:

| Record            | Owner field                  |
| ----------------- | ---------------------------- |
| Incident          | `reported_by_tenant_user_id` |
| Hazard assessment | `reported_by_tenant_user_id` |
| Inspection        | `inspector_tenant_user_id`   |
| Corrective action | `owner_tenant_user_id`       |
| Form response     | `submitted_by`               |
| Journal           | `person_id`, the author      |
| Training record   | `person_id`                  |

### Tenant isolation

1. Every tenant table has `tenant_id`. In `email_log` and `sms_log` it can be empty, for messages sent by the platform.
2. `packages/db/src/migrate.ts` installs the policies on all 200 tables in one transaction, and can run again safely.
3. The policy is `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`. With no tenant set, no row matches.
4. `ENABLE` and `FORCE ROW LEVEL SECURITY` are both set, so the policy also applies to the table owner.
5. `report_definitions` has separate policies for reading and writing.
6. `ctx.db(...)` opens a transaction, sets `app.tenant_id` and runs the query as `beaconhs_app`. The setting ends with the transaction.
7. `withSuperAdmin` always uses the `beaconhs_super` connection, which bypasses RLS. The bypass belongs to the database role, not to a setting that a query could change.
8. A request has exactly one active tenant.
9. `tenants` and `user` have no `tenant_id`, so they have their own policies (`ENABLE`, not `FORCE`: the owner stays exempt). `beaconhs_app` reads every row, updates only `settings` on its own tenant row, and can insert a user who is not a super-admin. `session`, `account` and `verification` are closed to it; Better Auth connects as `beaconhs_auth` through `AUTH_DATABASE_URL`. That login may also read the membership and language columns of `tenant_users` and `tenants`, across tenants, to pick the language of an auth email.

| Database role       | Can log in | Bypasses RLS | Use                                                                       |
| ------------------- | ---------- | ------------ | ------------------------------------------------------------------------- |
| `beaconhs_owner`    | No         | No           | Owns schema and tables                                                    |
| `beaconhs_migrator` | Yes        | No           | Migrations; can become the owner                                          |
| `beaconhs_app`      | Yes        | No           | Normal requests; audit rows can be added and read, not changed or deleted |
| `beaconhs_super`    | Yes        | Yes          | Cross-tenant work                                                         |
| `beaconhs_auth`     | Yes        | No           | Better Auth only                                                          |
| `beaconhs_backup`   | Yes        | Yes          | Read-only backups                                                         |

The roles are created in `scripts/cluster/provision.sql`.

## Login

- Better Auth keeps logins in `user`, `account`, `session` and `verification`. Sign-up is disabled.
- A person signs in with a password or a magic link. Rules and time limits are in [the technical requirements](TRD.md).
- `getRequestContext` in `apps/web/src/lib/auth.ts` finds the session, the active tenant, the membership, the permissions and the scopes for each request.
- The active tenant and role are remembered in cookies and checked again on the server.
- Removing a member sets the membership to `suspended`, clears roles and overrides, and unlinks the person. It also revokes the API keys that member created. Their records stay.
- Kiosks have no login. They use the tenant slug and a PIN. A new PIN has 6 to 12 digits; a PIN of 4 or 5 digits set earlier keeps working.
- API calls use a key from `api_keys`, with its own permissions.

## Who can view, create, edit and delete

Permissions are strings such as `incidents.create`. The list is `PERMISSION_CATALOGUE` in `packages/db/src/schema/iam.ts`, and built-in roles are in `BUILTIN_ROLES` in the same file.

How access is decided:

1. A super-admin can do everything.
2. Otherwise the permissions of all assigned roles are added together. The role switcher can narrow them to one role.
3. Overrides are applied. A `deny` wins over a `grant`.
4. A wildcard such as `incidents.*` covers its group. `read.all` covers `read.site` and `read.self`.
5. For records with read tiers, `packages/tenant/src/visibility.ts` then filters rows: all, records at assigned sites, or own records. A person with the site tier but no assigned site sees only their own records.
6. A Builder app can also limit which roles open it.

Built-in roles. "All", "Site" and "Own" are read tiers. A dash means no permission.

| Area                                            | Worker                        | Foreman | Safety manager | Tenant admin     |
| ----------------------------------------------- | ----------------------------- | ------- | -------------- | ---------------- |
| Incidents: view                                 | Own                           | Site    | All            | All              |
| Incidents: create                               | Yes                           | Yes     | Yes            | Yes              |
| Incidents: edit                                 | Own draft, reporting sections | Yes     | Yes            | Yes              |
| Incidents: investigate and close                | -                             | -       | Yes            | Yes              |
| Incidents: delete                               | Own                           | Own     | Yes            | Yes              |
| Incidents: manage setup                         | -                             | -       | Yes            | Yes              |
| Hazard assessments: view                        | Own                           | Site    | All            | All              |
| Hazard assessments: create and edit             | Yes                           | Yes     | Yes            | Yes              |
| Hazard assessments: review                      | -                             | -       | Yes            | Yes              |
| Hazard assessments: delete                      | Own                           | Own     | Own            | Yes              |
| Inspections: view                               | Own                           | Site    | All            | All              |
| Inspections: create and edit                    | Yes                           | Yes     | Yes            | Yes              |
| Inspections: manage types                       | -                             | -       | Yes            | Yes              |
| Inspections: delete                             | Own                           | Own     | Yes            | Yes              |
| Corrective actions: view                        | Own                           | Site    | All            | All              |
| Corrective actions: create and edit             | -                             | Yes     | Yes            | Yes              |
| Corrective actions: verify                      | -                             | -       | Yes            | Yes              |
| Journals: view                                  | Own                           | Site    | All            | All              |
| Journals: write and delete                      | Own                           | Own     | Yes            | Yes              |
| Form responses: view                            | Own                           | Site    | All            | All              |
| Form responses: fill in                         | Yes                           | Yes     | Yes            | Yes              |
| Form responses: delete                          | Own                           | -       | -              | Yes              |
| Builder: create and publish                     | -                             | -       | Yes            | Yes              |
| Training: view                                  | Own                           | All     | All            | All              |
| Training: manage                                | -                             | -       | Yes            | Yes              |
| Documents: read and acknowledge                 | Yes                           | Yes     | Yes            | Yes              |
| Documents: run group sign-off                   | -                             | Yes     | Yes            | Yes              |
| Documents: manage                               | -                             | -       | Yes            | Yes              |
| Equipment: view                                 | -                             | Site    | All            | All              |
| Equipment: manage and check out                 | -                             | -       | Yes            | Yes              |
| Equipment: inspect                              | -                             | Yes     | Yes            | Yes              |
| Vehicle log                                     | -                             | Own     | Yes            | Yes              |
| PPE: view                                       | Own                           | All     | All            | All              |
| PPE: issue and inspect                          | -                             | Yes     | Yes            | Yes              |
| PPE: manage and return to service               | -                             | -       | Yes            | Yes              |
| Compliance: view and assign                     | -                             | Yes     | Yes            | Yes              |
| Compliance: manage                              | -                             | -       | Yes            | Yes              |
| Reports and Insights: view                      | -                             | Yes     | Yes            | Yes              |
| Reports and Insights: build                     | -                             | -       | Yes            | Yes              |
| Integrations                                    | -                             | -       | Yes            | Yes              |
| People and locations: manage                    | -                             | -       | -              | Yes              |
| Users, roles, settings, API keys, audit, export | -                             | -       | -              | Yes              |
| Platform pages                                  | -                             | -       | -              | Super-admin only |

Notes:

- A person can always see their own private details in `people`. Others need the right to manage people.
- A worker finishes their own incident draft through `incidents.create`. After it is submitted, only `incidents.update` can change it.
- Deleting any incident and changing incident setup need `incidents.manage`. A read tier never gives them.
- Changing corrective-action automations and deciding their approval steps need `ca.manage`. `ca.update` only edits records.
- An API key deletes an incident only with `incidents.manage`, and only one its read tier shows (`incidents.read.all` for the whole tenant).
- The same read tier applies when an API key edits an incident, and in the API edit and delete handlers for corrective actions, inspections and equipment (`ca.read.all`, `inspections.read.all`, `equipment.read.all` for the whole tenant). `/api/v1/{entity}/{id}` returns 404 for report-backed `corrective_actions` and `equipment_items`; physical-table `inspection_records` is eligible for per-record access.
- A stored file attached to a record opens only for people who may see that record (`apps/web/src/lib/attachment-access.ts`). One visible owner is enough. Profile photos, and files with no owning record such as an image in rich text, open for signed-in members of the tenant who have the link.
- A record makes its files visible, so a caller may link a file only if they can open it before the link is written (`apps/web/src/lib/attachment-linking.ts`). A new upload has no owner and passes. Files the same record already has are not checked again. A hidden file gives the same error as a missing one. Every action that takes a file id from the browser or the API calls this check.
- A trigger on `form_responses` keeps `form_response_files`, the files named in a response's answers. A file stays listed after its answer changes, because signed versions of an assessment still show it.
- PPE visibility is decided in `apps/web/src/lib/ppe-visibility.ts`: reading, managing, issuing, returning or inspecting PPE shows the whole register; everyone else sees only the PPE they hold.
- Nobody changes their own roles, permission overrides or linked person record. An administrator can grant only roles, overrides, role permissions and API key permissions within their own effective permissions; a tenant admin can grant any (`apps/web/src/lib/access-grants.ts`). Roles cannot be edited while viewing as another user.
- Exports need `admin.data.export` and the read right for that module. They are blocked during impersonation. Reports are the exception to the first rule: `reports.read` is enough to export a report the member can open.
- `forms.response.read.all` only shows app responses. Editing, locking or finalizing another member's response, or ending their monitored session, needs `forms.response.update` as well.
- The built-in roles are stored in each tenant, so a tenant can edit them. The table shows the starting values.

## When things are deleted

| What                                                                               | What happens                                                                                        |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Most main records                                                                  | Soft delete: `deleted_at` is set, the row disappears from lists and the audit log keeps the action  |
| Form response                                                                      | Soft delete. Its scores are removed                                                                 |
| Document                                                                           | Soft delete. Refused while a published book or an active obligation uses it                         |
| Corrective action                                                                  | Soft delete through the REST API only. The web app has no delete action; use the `cancelled` status |
| Corrective action, incident and assessment photos, factors, whys and similar parts | Removed from the database                                                                           |
| Departments, crews, trades, groups, tags, schedules, report definitions            | Removed from the database                                                                           |
| Member of a tenant                                                                 | Kept and suspended                                                                                  |
| Tenant                                                                             | No delete screen was found. The database would remove all rows of a deleted tenant                  |
| Stored file                                                                        | Queued in `storage_object_deletion_outbox` and removed by a job that runs every minute              |

A daily job at 03:30 removes old log rows (`packages/db/src/maintenance.ts`). A super-admin can change each period or keep rows forever in `/platform/database`.

| Table                                 | Days kept by default |
| ------------------------------------- | -------------------- |
| `equipment_telemetry_observations`    | 90                   |
| `sync_runs`, finished runs only       | 90                   |
| `notifications`                       | 180                  |
| `email_log`, `sms_log`                | 365                  |
| `domain_event_outbox`, published only | 365                  |
| `audit_log`, `compliance_dispatches`  | 730                  |
| `kiosk_scans`                         | 1,095                |

## Open questions

1. How long must incident, training and audit records be kept by law where the first customer works? The audit log is removed after two years by default.
2. What happens when a tenant leaves: export, retention and full deletion? No process exists.
3. Should soft-deleted records ever be removed for good? No job does this today.
4. Should a corrective action be deletable in the web app, as it is through the API, or is `cancelled` enough?
