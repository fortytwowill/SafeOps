# Screens and flows

Checked against `fc6d823c` on 2026-12-23.

## How people arrive

| Arrival                           | What happens                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| The site address `/`              | Goes to `/dashboard`, or to `/login` when signed out                                                                           |
| Invitation email                  | A one-time link signs the person in through `/invite/accept` and opens `/dashboard`. A bad or used link opens `/invite/status` |
| A link while signed out           | `/login`, then back to the requested page                                                                                      |
| Signed in without active access   | `/auth/continue` explains whether an invitation is waiting or access is suspended                                              |
| Shared tablet                     | `/kiosk?t=<tenant-slug>` or `/equipment-kiosk?t=<tenant-slug>`, then the PIN                                                   |
| QR code on equipment              | `/equipment/scan/[qrToken]`, which opens the station with the item                                                             |
| QR code on a certificate or badge | `/verify/[token]` or `/verify/person/[token]`, without signing in                                                              |
| Notification                      | Opens the related record                                                                                                       |

There is no sign-up page. The login page tells people to contact their administrator.

## Screens

The app has 290 `page.tsx` files and 85 route handlers under `apps/web/src/app`. These tables give the main routes of every module, in menu order from `apps/web/src/lib/nav/registry.ts`. A tenant can change its menu. "Who" names the permission; the roles that hold each one are in [the backend schema](BACKEND-SCHEMA.md).

### Without signing in

| Route                                 | Screen             | Purpose                               | Who                                 |
| ------------------------------------- | ------------------ | ------------------------------------- | ----------------------------------- |
| `/login`                              | Sign in            | Password or magic link                | Anyone with an account              |
| `/forgot-password`, `/reset-password` | Reset password     | Ask for a link, set a new password    | Anyone with an account              |
| `/auth/continue`, `/invite/status`    | Access status      | Explain why access is not active      | Invited or suspended people         |
| `/kiosk`                              | Kiosk              | Sign in and out of a site             | Holder of the tenant PIN            |
| `/equipment-kiosk`                    | Equipment kiosk    | Check equipment in and out            | Holder of the equipment station PIN |
| `/verify/[token]`                     | Certificate check  | Show whether a certificate is valid   | Anyone with the link                |
| `/verify/person/[token]`              | Badge check        | Show a person's training and skills   | Anyone with the link                |
| `/source`                             | Source and licence | Offer the source code of this version | Anyone                              |

### Overview

| Route                                                                                                                                     | Screen         | Purpose                                          | Who                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------ | ------------------------------------ |
| `/dashboard`, `/dashboard/customize`                                                                                                      | Dashboard      | Widgets for the role; choose and arrange them    | Everyone; widgets follow permissions |
| `/assistant`, `/assistant/[id]`                                                                                                           | Assistant      | Ask questions about tenant data                  | `assistant.use`                      |
| `/feed`                                                                                                                                   | Feed           | Recent activity the person may see               | Everyone                             |
| `/my`                                                                                                                                     | Workspace      | Personal hub                                     | Everyone                             |
| `/my/in-progress`, `/my/tasks`, `/my/training`, `/my/wallet`, `/my/incidents`, `/my/inspections`, `/my/hazard-assessments`, `/my/history` | Personal lists | Own drafts, actions, training, cards and records | Everyone                             |
| `/notifications`, `/notifications/preferences`                                                                                            | Inbox          | Read notices; choose channels                    | Everyone                             |
| `/account`                                                                                                                                | Account        | Profile, password and saved signature            | Everyone                             |

### Frontline

| Route                                                                                                                                                          | Screen                    | Purpose                                                            | Who                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `/inspections/records`, `/inspections/records/[id]`                                                                                                            | Site inspections          | List, start, fill in and submit                                    | `inspections.*`                                                   |
| `/inspections/types`, `/inspections/banks`                                                                                                                     | Inspection setup          | Checklists and reusable criteria                                   | `inspections.manage`                                              |
| `/hazard-assessments`, `/hazard-assessments/[id]`                                                                                                              | Hazard assessments        | List, fill in, sign and review                                     | `hazid.*`                                                         |
| `/hazard-assessments/hazards`, `/hazard-assessments/tasks`, `/hazard-assessments/types`, `/hazard-assessments/risk-matrix`                                     | Assessment setup          | Libraries, types and risk scale                                    | `admin.settings.manage`                                           |
| `/journals`, `/journals/records`, `/journals/tags`                                                                                                             | Journals                  | Write, browse and tag entries                                      | `journals.*`; tags need `journals.assign` and `journals.read.all` |
| `/incidents`, `/incidents/[id]`                                                                                                                                | Incidents                 | Report, investigate and close                                      | `incidents.*`                                                     |
| `/incidents/classifications`, `/incidents/injury-types`, `/incidents/hours`                                                                                    | Incident setup            | Categories, injury names and hours worked for rates                | `incidents.manage`                                                |
| `/corrective-actions`, `/corrective-actions/[id]`                                                                                                              | Corrective actions        | Track to verification and close                                    | `ca.*`                                                            |
| `/corrective-actions/reports/aging`, `/corrective-actions/reports/overdue`, `/corrective-actions/reports/by-assignee`, `/corrective-actions/reports/by-source` | Action reports            | Find late work and its sources                                     | Rows limited by the `ca.read.*` tier                              |
| `/apps/templates/[id]/records`; `/apps/by-key/[key]/fill` is a stable link to it                                                                               | Toolbox talks, Lift plans | Built-in Builder apps, pinned in the menu when the tenant has them | People the app allows                                             |
| `/tools`, `/tools/safe-distance`                                                                                                                               | Tools                     | Safe-distance calculator and apps shown as tools                   | `tools.safe-distance.use` for the calculator                      |

### Knowledge

| Route                                                                                                 | Screen                  | Purpose                                                                   | Who                                                              |
| ----------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `/training/records`, `/training/skills`                                                               | Certificates and skills | Records, expiry and files                                                 | `training.read.*`                                                |
| `/training/courses`, `/training/classes`, `/training/classes/calendar`                                | Courses and classes     | Plan and deliver training                                                 | `training.course.manage`, `training.class.manage`                |
| `/training/learn/[courseId]`                                                                          | Lesson player           | Take a course                                                             | Enrolled person                                                  |
| `/training/courses/[id]`                                                                              | Course page             | Read-only course details and lesson list; the course builder for managers | Any member; builder needs `training.course.manage`               |
| `/training/assessments`, `/training/library`, `/training/authorities`, `/training/credential-designs` | Training setup          | Tests, content, issuers and card design                                   | Training managers                                                |
| `/documents`, `/documents/[id]`, `/documents/[id]/read`                                               | Documents               | Find, read and acknowledge                                                | `documents.read`                                                 |
| `/documents/[id]/editor`                                                                              | Document editor         | Edit in Collabora                                                         | `documents.manage`                                               |
| `/documents/[id]/sign-off`                                                                            | Group sign-off          | Collect signatures from a crew                                            | `documents.signoff` with `documents.read`, or `documents.manage` |
| `/documents/books`, `/documents/management-reviews`, `/documents/types`, `/documents/categories`      | Document control        | Books, reviews and classification                                         | `documents.manage`                                               |
| `/help`, `/help/[slug]`                                                                               | User guide              | Articles for features the person can open                                 | Everyone                                                         |

### Assets and people

| Route                                                                                                             | Screen        | Purpose                              | Who                                                     |
| ----------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------ | ------------------------------------------------------- |
| `/people`, `/people/[id]`                                                                                         | People        | Directory and personal file          | Everyone; private details are limited                   |
| `/people/departments`, `/people/trades`, `/people/crews`, `/people/groups`, `/people/titles`, `/people/org-chart` | People setup  | Structure and job titles             | `admin.org.manage`                                      |
| `/locations`, `/locations/[id]`, `/locations/units`                                                               | Locations     | Customers, projects, sites and areas | View: everyone; units and changes: `admin.org.manage`   |
| `/kiosk-history`                                                                                                  | Kiosk history | Site sign-ins and sign-outs          | `admin.users.manage` or `admin.audit.read`              |
| `/equipment`, `/equipment/[id]`, `/equipment/map`                                                                 | Equipment     | Register, details and map            | `equipment.read.*`                                      |
| `/equipment/station`                                                                                              | Station       | Scan to check in and out             | `equipment.custody`                                     |
| `/equipment/inspections`, `/equipment/maintenance`, `/equipment/work-orders`                                      | Upkeep        | Inspections, due work and repairs    | Equipment permissions by action                         |
| `/equipment/vehicle-log`, `/equipment/vehicle-log/summary`                                                        | Vehicle log   | Daily distance and annual summary    | `equipment.vehicle-log.update.own` or equipment readers |
| `/ppe`, `/ppe/[id]`, `/ppe/inspections`                                                                           | PPE           | Register, issue and inspect          | Own PPE: everyone; whole register: any `ppe.*` action   |
| `/ppe/types`, `/ppe/banks`                                                                                        | PPE setup     | Types and criteria                   | `ppe.manage`                                            |

### Assurance and administration

| Route                                                                                                               | Screen             | Purpose                                                  | Who                                                                           |
| ------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `/compliance`                                                                                                       | Compliance         | Overview of obligations                                  | `compliance.read`; others go to `/compliance/mine`                            |
| `/compliance/mine`, `/compliance/obligations`, `/compliance/aging`, `/compliance/expiring`, `/compliance/by-person` | Compliance lists   | Own obligations, setup and late work                     | Own list: everyone; others `compliance.read`                                  |
| `/insights`, `/insights/library`, `/insights/cards/new`                                                             | Insights           | Dashboards and cards                                     | `insights.read`, `insights.create`, `insights.publish`                        |
| `/reports`, `/reports/definitions/[id]`, `/reports/schedules`                                                       | Reports            | Run, build and schedule                                  | `reports.read`, `reports.builder`, `reports.schedule`                         |
| `/reports/briefs`, `/reports/briefs/[id]`                                                                           | AI briefs          | Written analyses with sources                            | `briefs.read`, `briefs.manage`                                                |
| `/apps`, `/apps/templates/[id]/designer`                                                                            | Builder            | Create apps, rules, Flows and access                     | `forms.template.*`                                                            |
| `/apps/templates/[id]/records`, `/apps/templates/[id]/fill`, `/apps/responses/[id]`                                 | App records        | List, fill in and view responses                         | `forms.response.*` and app access                                             |
| `/apps/sessions`                                                                                                    | Monitored sessions | Timed check-ins and overdue alerts                       | Rows limited by the form read tier                                            |
| `/admin/users`, `/admin/roles`                                                                                      | Users and roles    | Invite, assign and define access                         | `admin.users.manage`, `admin.roles.manage`                                    |
| `/admin/settings`, `/admin/navigation`, `/admin/notifications`, `/admin/walkthroughs`                               | Tenant settings    | Name, languages, kiosk PIN, menu, notices and tours      | `admin.settings.manage`; menu `admin.nav.manage`                              |
| `/admin/email`, `/admin/sms`, `/admin/ai`, `/admin/printing`                                                        | Providers          | The tenant's own services, when the platform allows them | `admin.settings.manage`                                                       |
| `/admin/integrations`, `/admin/api-keys`, `/admin/data-sources`                                                     | Connections        | Sync, automations, keys and reference lists              | `admin.integrations.manage`, `admin.api-keys.manage`, `admin.settings.manage` |
| `/admin/audit`, `/admin/email-log`, `/admin/sms-log`, `/admin/assistant-log`                                        | Logs               | See what happened                                        | `admin.audit.read`                                                            |
| `/admin/export`                                                                                                     | Export             | Download data                                            | `admin.data.export`                                                           |
| `/platform/tenants`, `/platform/tenants/new`, `/platform/users`                                                     | Platform           | Manage tenants and users                                 | Super-admin                                                                   |
| `/platform/email`, `/platform/sms`, `/platform/ai`, `/platform/feedback`, `/platform/database`                      | Platform services  | Providers and data retention                             | Super-admin                                                                   |

Most modules also have `/<module>/manage`, which opens the first setup page the person may use, and `/<module>/flows` for automations.

## Main path

A worker reports an incident and the safety team closes it.

1. The worker signs in and lands on `/dashboard`.
2. They open **Incidents** and choose **Report incident**.
3. SafeOps creates a draft with a reference and opens `/incidents/[id]`. There is no separate form page.
4. The worker fills in Overview, People, Medical, Injuries, Key metrics and Root cause. Edits save as they type.
5. They choose **Submit report**. The site and the event details must be filled in.
6. The report is no longer a draft. Flows set to run on submit now start.
7. A safety manager records the timeline, factors, five whys, preventative steps and lost time.
8. They create corrective actions where needed and move the status along: reported, under investigation, pending review.
9. They set the status to **Closed**. The record locks. It can be reopened.

The draft appears in the incident list as soon as it is created. Starting it also records the `incident_reported` notification event; submitting starts the submit Flows (`apps/web/src/lib/incident-events.ts`).

## Other paths

- **Inspection:** choose a type, answer each criterion, add photos and actions, collect signatures, submit.
- **Hazard assessment:** choose a type, add tasks, hazards and controls, score the risk, sign, send for review. It can be copied to a new job.
- **Corrective action:** create, assign an owner and due date, record the work, verify when required, close.
- **Builder app:** design, publish a version, set access, fill in, review. A failed answer can create an incident or corrective action through a Flow.
- **Training:** plan a course and class, record attendance, issue the certificate, remind before expiry.
- **Document:** draft, publish, read and acknowledge, review on schedule.
- **Equipment:** scan a badge, scan items, check out or in. An item can be reported missing and found.
- **Obligation:** choose the requirement, audience and recurrence. A scan job runs every minute and sends reminders on the tenant's schedule.
- **Monitored session:** start, check in before each deadline, finish. A missed check-in escalates.
- **Impersonation:** an authorized administrator acts as a member for up to 30 minutes, with a banner.
- **Bug report:** choose **Report a bug**, describe it and attach a screenshot. It is emailed to the operator.

## What each click does

| Action                     | Checked                                                                                                   | While loading               | Success                                                                                   | Error                                                                   | Next screen                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------ |
| Sign in with a password    | Email and password                                                                                        | Button disabled, "Working…" | Session starts                                                                            | Message in the form                                                     | Requested page or `/dashboard` |
| Send magic link            | Email                                                                                                     | Button disabled, "Working…" | Message that the link was sent                                                            | "Could not send magic link"                                             | Same page                      |
| Ask for a password reset   | Email                                                                                                     | "Sending…"                  | Same message whether or not the account exists                                            | Message in the form                                                     | Same page                      |
| Report incident            | `incidents.create`                                                                                        | Request in progress         | Draft and audit entry created, event recorded                                             | No-access or error screen                                               | `/incidents/[id]`              |
| Edit a field on a record   | Right to edit this record, record not locked, an app record not closed, value not changed by someone else | Save status                 | Saved; sync starts 1.2 seconds after the last change                                      | Kept on the device and retried, or a conflict is shown                  | Same page                      |
| Submit report              | Own draft or edit right, not locked, site and event details filled in                                     | Unsent edits go first       | Draft flag cleared, submit Flows start                                                    | "Fill in Site and Event details / cause before you submit this report." | Same page                      |
| Change incident status     | Edit right; closing needs `incidents.close`                                                               | Menu disabled               | Status, audit entry and notification                                                      | No-access or error message                                              | Same page                      |
| Delete incident            | `incidents.manage`, or own report with `incidents.delete.own`                                             | Confirmation first          | Soft delete and audit entry                                                               | "You cannot delete this incident."                                      | `/incidents`                   |
| Copy incident              | `incidents.create` and access to the source                                                               | Request in progress         | New draft                                                                                 | Error screen                                                            | New `/incidents/[id]`          |
| Verify a corrective action | `ca.verify`, not locked, verification required                                                            | Request in progress         | Verifier, time and note saved                                                             | "Verification is not required for this action." or similar              | Same page                      |
| Unlock a kiosk             | Active tenant, right PIN, attempt limits                                                                  | Request in progress         | Kiosk opens                                                                               | "Invalid PIN", or how long to wait                                      | Same page                      |
| Kiosk sign-in or sign-out  | PIN again, active person, valid site and crew                                                             | Request in progress         | Scan and audit entry saved                                                                | Reason shown on the tablet                                              | Same page                      |
| Create tenant              | Super-admin, name                                                                                         | Request in progress         | Tenant with roles, reports, document types and Lift Plan. Nothing is kept if a step fails | Error screen                                                            | `/platform/tenants`            |
| Export CSV                 | `admin.data.export`, module read right, not impersonating                                                 | Browser download            | File                                                                                      | No-access screen                                                        | Same page                      |

## Empty, offline and error screens

| Situation                           | What the person sees                                                                                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty list                          | A title, one sentence and the first action when allowed, for example "No incidents reported"                                                                                              |
| No match for a search or filter     | "No matching incidents", or similar for the module                                                                                                                                        |
| Loading                             | Skeletons shaped like the page                                                                                                                                                            |
| New page without a connection       | "You are offline", in English, French and Spanish, from `apps/web/public/offline.html`                                                                                                    |
| Connection lost on an open record   | Edits stay on the device and are sent later. Submitting and status changes need a connection. This covers the 18 record types in `apps/web/src/lib/offline-drafts/record-sync-modules.ts` |
| Someone else changed the same field | The newer value is not overwritten silently; a conflict is shown                                                                                                                          |
| No permission                       | "You do not have access" and advice to ask an administrator. Some pages go back to the module or dashboard instead                                                                        |
| Record missing or hidden            | Not-found page. Inside the app the menu stays                                                                                                                                             |
| Page crash                          | "This page could not load", a reference, **Try again** and **Go to dashboard**                                                                                                            |
| App cannot start                    | "SafeOps could not start", with a reference, in the person's language                                                                                                                     |
| Session ended                       | Login page with "Your session expired. Sign in again to continue."                                                                                                                        |
| New version deployed                | A banner. An old tab that cannot load a part reloads once                                                                                                                                 |
| Kiosk problem                       | Separate notices for a missing address, unavailable workspace and missing PIN                                                                                                             |
| Planned outage                      | `deploy/maintenance.html`, once a proxy is set to show it                                                                                                                                 |

## First-time setup

1. The operator sets the environment, runs the migrations and creates the storage bucket. Locally, follow [the quick start](../QUICKSTART.md).
2. A super-admin signs in. The local seed creates `admin@beaconhs.local`.
3. In `/platform/email`, they set the email provider. Without one, invitations cannot be sent in production.
4. In `/platform/tenants/new`, they enter a name, slug, region and languages.
5. They switch to the tenant and invite the first administrator in `/admin/users/invite`.
6. The administrator opens the one-time link and lands on `/dashboard`.
7. They set names, languages, hierarchy and the kiosk PIN in `/admin/settings`, then the risk matrix, locations, people and roles.
8. They set up inspection types, assessment types, courses, documents and obligations. The new-tenant defaults include no inspection or assessment types.
9. New people can follow guided tours such as `welcome` and `report-incident`.

How the first super-admin is created in production is not documented in the repository.

## Open questions

1. How should the first production super-admin be created safely?
2. Should the "incident reported" event wait until the report is submitted? Today it is recorded when an empty draft is started.
3. Should there be a setup checklist for a new tenant?
4. Should new tenants start with sample inspection and assessment types?
5. Which screens must be tested on real site devices before launch?
