# Product requirements

Checked against `fc6d823c` on 2026-12-23.

## Name and idea

**SafeOps** is a health, safety and environment (HSE) platform for industrial sites. One installation serves many companies. Each company works in its own **tenant** (shown on screen as **Workspace**), and PostgreSQL keeps the tenants apart.

SafeOps is a maintained, modified fork of BeaconHS (`braedonsaunders/beaconhs`), licensed AGPL-3.0-or-later. Most product features come from upstream. SafeOps adds its own name, look, languages, runtime and support tools.

| Origin            | What it covers                                                                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Upstream BeaconHS | Tenancy, roles, all safety modules, Builder, compliance, reports, Insights, AI assistant and briefs, integrations, REST API, kiosks                                                                                                                                      |
| SafeOps           | Product name through one seam, blue theme and hard-hat mark, Canadian English, Canadian French and Latin American Spanish, Bun runtime, PostgreSQL 19, `/source` page, bug reports by email, offline page, no-access, crash and loading screens, static maintenance page |

Words in this file follow [`GLOSSARY.md`](../../GLOSSARY.md).

## Who uses it and what they need

The four tenant roles are built in (`packages/db/src/schema/iam.ts`). A tenant can add its own roles.

| User                         | Main need                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Worker                       | Report an incident, start an inspection or hazard assessment, keep a journal, read and acknowledge documents, see own training |
| Foreman / Supervisor         | See the site's records, assign and follow corrective actions, issue and inspect PPE, run group document sign-off               |
| Safety Manager               | Investigate and close incidents, build forms, manage training, equipment, PPE, documents and compliance, run reports           |
| Tenant Admin                 | Manage users, roles, settings, navigation, integrations, API keys and the audit log                                            |
| Platform super-admin         | Create tenants, manage platform email, SMS and AI, and support every tenant. This is a flag on the user, not a tenant role     |
| Person at a kiosk            | Sign in or out of a site, or check equipment in or out, on a shared tablet without an account                                  |
| Person checking a credential | Open a public link or QR code and confirm that a certificate or badge is valid                                                 |

## Problem today

Inferred from `README.md`: crews move between sites, equipment moves, certifications expire, permits need signatures before work starts, and an auditor later asks for proof. Paper and separate tools make that proof hard to assemble. Rigid safety software also needs a new module for each kind of form.

No user research, customer interviews or baseline measurements are in the repository.

## Features (most to least important)

All features in this table exist in the code. Build status by step is in [the implementation plan](IMPLEMENTATION-PLAN.md). The order is inferred from the roles and navigation; the owner has not ranked it.

| #   | Feature                                | What it does                                                                                                                                    | Main routes                                         |
| --- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1   | Tenant isolation, roles and audit      | Keeps companies apart, limits what each role can see and do, records who changed what                                                           | `/admin/users`, `/admin/roles`, `/admin/audit`      |
| 2   | Incidents                              | Draft report, people, injuries, medical and lost time, investigation timeline, contributing factors, five whys, preventative steps, photos, PDF | `/incidents`                                        |
| 3   | Hazard assessments                     | Tasks, hazards, controls, PPE, questions, risk scores before and after controls, signatures, copy, review                                       | `/hazard-assessments`                               |
| 4   | Site inspections                       | Types, reusable criteria banks, pass or fail answers, photos, customer signature, follow-up corrective actions                                  | `/inspections/records`                              |
| 5   | Corrective actions                     | Standalone or linked records with owner, due date, verification, photos, ageing reports                                                         | `/corrective-actions`                               |
| 6   | Builder apps                           | Drag-and-drop forms with 46 field types, conditions, formulas, scoring, steps, signatures, Flows and AI drafting                                | `/apps`                                             |
| 7   | Compliance                             | One hub of obligations with audience, recurrence, status, ageing and expiry                                                                     | `/compliance`                                       |
| 8   | Training                               | Courses, classes, lessons, assessments, records, certificates, skills, wallet cards                                                             | `/training`, `/my/training`                         |
| 9   | Documents                              | Versioned library, reading and acknowledgement, group sign-off, reviews, books, management reviews                                              | `/documents`                                        |
| 10  | Equipment                              | Register, QR labels, check-in and check-out, map, inspections, work orders, maintenance, vehicle log                                            | `/equipment`                                        |
| 11  | PPE                                    | Types, items, issue and return, pre-use and annual inspections, expiry                                                                          | `/ppe`                                              |
| 12  | Journals                               | Dated field logs with photos, weather and tags                                                                                                  | `/journals`                                         |
| 13  | People and locations                   | Directory, departments, trades, crews, groups, titles, org chart, badges; customer, project, site and area tree                                 | `/people`, `/locations`                             |
| 14  | Kiosks and public verification         | Site sign-in, equipment station, public certificate and badge checks                                                                            | `/kiosk`, `/equipment-kiosk`, `/verify/[token]`     |
| 15  | Dashboard, feed and personal workspace | Role-based widgets, recent activity, own work in progress                                                                                       | `/dashboard`, `/feed`, `/my`                        |
| 16  | Notifications                          | In-app inbox, email, web push, and SMS, with preferences                                                                                        | `/notifications`                                    |
| 17  | Reports and Insights                   | 30 seeded reports, a report builder, schedules, dashboards and cards                                                                            | `/reports`, `/insights`                             |
| 18  | AI assistant and briefs                | Chat over permitted tenant data, and scheduled written analyses with sources                                                                    | `/assistant`, `/reports/briefs`                     |
| 19  | Integrations and REST API              | Inbound sync, outbound automations, API keys, OpenAPI document                                                                                  | `/admin/integrations`, `/admin/api-keys`, `/api/v1` |
| 20  | Field tools                            | Safe-distance calculator for pneumatic pressure tests, plus Builder apps shown as tools                                                         | `/tools`                                            |
| 21  | User guide and guided tours            | 44 permission-aware articles and step-by-step tours                                                                                             | `/help`                                             |
| 22  | Platform administration                | Tenants, users, platform providers, database retention                                                                                          | `/platform`                                         |

Three facts are easy to get wrong:

- **Toolbox Talk** and **Lift Plan** are Builder apps, not modules. The sidebar pins each one when the tenant has it. New tenants receive Lift Plan; Toolbox Talk is only added by the local seed (`packages/db/src/seed/tenant-defaults.ts`, `packages/db/src/seed.ts`).
- Timed **monitored sessions** are a Builder capability for any app, not a separate lone-worker module.
- Equipment has maintenance expense entries and work-order costs. It has no charge-out rates, ROI or billing.

## Out of scope

- Payments, subscriptions and billing for tenants.
- Equipment charge-out, revenue, ROI and accounting (`docs/LEGACY_REPORT_PARITY.md`).
- Self-service sign-up. Accounts are created by invitation.
- Native iOS or Android apps. The web app can be installed from the browser.
- Starting the app or opening a new page without a connection. Only edits on an already open form or record can wait for a connection.
- Tenant-uploaded server code. Server extensions are installed by the operator only (`docs/TENANT_EXTENSIONS.md`).
- Company-specific migration tools. They stay in the private, ignored `packages/etl`.

## Success signal

**Hazards get fixed on time: at least 90% of the corrective actions due in a month are closed by their due date.**

Working target, chosen on 2026-12-23 and not yet measured. Change it here once real use shows it is wrong.

- **How to measure:** for each tenant and month, compare `closed_at` with `due_on` in `packages/db/src/schema/corrective-actions.ts`. Actions still open past the due date count as late. Report actions with no due date separately, so that leaving the date out cannot improve the number.
- **Why this one:** reports and forms only matter if the problem they found gets fixed.
- **Watch beside it:** at least 90% of incidents reported within 24 hours, from `occurred_at` to `reported_at` in `packages/db/src/schema/incidents.ts`. A falling number of incidents is not a success signal, because it can mean that people stopped reporting.

## User stories

1. As a worker, I start an incident report, leave it as a draft and submit it when the site and event details are filled in.
2. As a worker, I keep typing on an open record when the signal drops, and my edits are sent when it returns.
3. As a foreman, I see incidents for the sites assigned to me, and not those of other sites.
4. As a safety manager, I record the timeline, causes and preventative steps, then close the incident, which locks it.
5. As a safety manager, I build a form, publish a version and have failed answers create a corrective action.
6. As a safety manager, I assign an obligation to a group and see who is overdue.
7. As a tenant admin, I invite a person by email and choose their role.
8. As a tenant admin, I read the audit log to see who changed a record.
9. As a super-admin, I create a tenant that starts with built-in roles, reports and document types.
10. As a visitor to a site, I sign in on a tablet that a supervisor unlocked with the kiosk PIN.
11. As a client, I scan a QR code and see whether a certificate is valid.
12. As a French-speaking worker, I use the app in Canadian French.

## Open questions

1. Who is the first customer or site, and on what date?
2. Which features must be ready for launch, and which can wait?
3. Should every new tenant also receive the Toolbox Talk app?
4. Who reviews the French and Spanish? `GLOSSARY.md` says the terminology is machine-assisted and has not been reviewed by a native speaker.
5. Which regulator's terms are the default? A tenant can set its own, but no launch region is recorded beyond the `ca-central-1` default.
