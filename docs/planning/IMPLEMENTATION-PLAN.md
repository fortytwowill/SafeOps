# Implementation plan

Checked against `fc6d823c` on 2026-12-23.

This file is the only place that records build status. `docs/IMPLEMENTATION_PLAN.md` has a similar name but is a different file: it is upstream BeaconHS history. It describes older versions and a private migration, and its status marks are not maintained for SafeOps. Do not plan from it.

## Rule

Do one step at a time. Test it, then start the next.

A step is done only when its tests have been run and the results reported. Code changes also follow the done rule in [`AGENTS.md`](../../AGENTS.md): six gates, migrations twice, then `remote-gate`.

## Where the project is now

| Step                          | Status      |
| ----------------------------- | ----------- |
| 1. Project on a test link     | Partly done |
| 2. Database and login         | Done        |
| 3. Main user path             | Done        |
| 4. Remaining features         | Partly done |
| 5. Errors, security and speed | Partly done |
| 6. Launch and roll back       | Not started |

- The upstream modules in [the PRD](PRD.md) are in the code. SafeOps added its brand, languages, runtime, PostgreSQL 19, source page, bug reports and offline, loading and error screens.
- The last six CI runs on `main` passed, including the run for the commit above.
- There is no hosted SafeOps environment, no production data and no recorded customer.
- "Done" here means built and covered by automated checks. No browser test suite exists, and no test by real users is recorded.

## Step 1: project on a test link

**Status:** Partly done.

**What goes in:** the repository, a container host, PostgreSQL 19, Redis 7, private S3 storage, an email provider, a domain with HTTPS, and the secrets listed in `.env.example`.

**What comes out:** an address where the owner can sign in and try the app.

**How to test it:**

```bash
bun install --frozen-lockfile
bun run format:check
bun run typecheck
bun run lint
bun run deadcode:check
bun run test
bun run build
```

Then open `/api/health/ready` on the test address. It must report ready at the deployed commit.

**What is left:**

- Choose the host and region.
- Publish the image. The `SafeOps image` workflow builds and tests it but does not push it.
- Write a SafeOps deployment. The Dokploy and Kubernetes files belong to upstream and are not used.
- Put `deploy/maintenance.html` behind the proxy.

## Step 2: database and login

**Status:** Done.

**What goes in:** the schema and 112 migrations in `packages/db`, the database roles in `scripts/cluster/provision.sql`, and Better Auth.

**What comes out:** isolated tenants, invitations, password and magic-link login, roles, overrides and an audit log.

**How to test it:**

```bash
kiri compose --profile local-db up -d
bun run db:migrate
bun run db:migrate
bun run db:seed
bun run --filter @beaconhs/db test
bun run dev
```

The second migration must apply nothing. Sign in as `admin@beaconhs.local` with a magic link from `http://localhost:8025`.

**What is left:** nothing blocks the next step. Before launch, decide on multi-factor login and document how the first production super-admin is created.

## Step 3: main user path

**Status:** Done.

**What goes in:** a worker, a safety manager, a site and the incident module.

**What comes out:** a report that goes from draft to submitted, investigated and closed, with an audit trail. The path is in [the flow document](FLOW.md).

**How to test it:**

```bash
bun run --filter @beaconhs/web test
bun run dev
```

By hand: start an incident as a worker, try to submit without a site, add the site and event details, submit, then investigate and close it as a safety manager. Check that the record is locked and that `/admin/audit` shows the changes.

**What is left:**

- Add an automated browser test of this path.
- Decide whether the "incident reported" notice should wait for submission. Today it is recorded when the draft is started.

## Step 4: remaining features

**Status:** Partly done.

**What goes in:** the other modules in the PRD.

**What comes out:** a complete workspace for the first customer.

**How to test it:**

```bash
bun run test
kiri compose --profile local-db --profile collabora up -d
bun run dev
```

By hand: complete one inspection, hazard assessment, corrective action, Builder app, class, document sign-off, equipment checkout, PPE issue and scheduled report.

**What is left:**

- Review the Canadian French and Latin American Spanish with native readers. They are machine-assisted.
- Decide whether new tenants receive the Toolbox Talk app. Only the local seed adds it.
- Decide whether to move queues to PostgreSQL. [ADR 0004](../adr/0004-move-queues-to-the-bullmq-postgresql-backend.md) is proposed and not started.
- Rank the launch features. Nothing is marked as optional today.
- Move `@beaconhs/ui` to Mantine ([ADR 0015](../adr/0015-render-the-ui-kit-with-mantine.md)). Done: provider, theme, CSS layers, buttons and labels; inputs use the theme's look on native elements; select boxes run on Mantine `Combobox`; badges, alerts, empty states, cards and skeletons use Mantine's look in SafeOps colours; tables, including record lists, data-entry grids and the Insights data and pivot tables, use the kit's `Table`; the Insights graphs use `@mantine/charts`.

## Step 5: errors, security and speed

**Status:** Partly done.

**What goes in:** the working app, a test link, and test accounts for each role.

**What comes out:** evidence that failures are clear, access rules hold and pages are fast enough on site devices.

**How to test it:**

```bash
bun run test
bun audit --prod
bun test scripts/cluster/prepare-tenant-plugins.test.mjs
scripts/cluster/dokploy-curl.test.sh
```

CI also runs Gitleaks, CodeQL and dependency review from `.github/workflows/security.yml`.

**What exists:** row-level security, permission checks, a content security policy, sealed credentials, rate limits, Sentry hooks, and offline, no-access, not-found and crash screens.

**What is left:**

- Check every role against every module by hand, and record the result.
- Fix label and error links in the form renderer ([ADR 0005](../adr/0005-keep-the-in-house-form-engine-not-formily.md)).
- Set speed targets and measure them. None are recorded.
- Get an independent security review before real data is stored.
- Watch the one moderate advisory that remains, in `glob@7.2.3` ([ADR 0009](../adr/0009-clear-the-dependency-advisories-inherited-from-upstream.md)).
- Bring the latest Drizzle snapshot in line with the schema, or record why it differs (see [the index](README.md)).

## Step 6: launch and roll back

**Status:** Not started.

**What goes in:** a finished step 5, written owner approval, and the launch gates in [the production runbook](../PRODUCTION_RUNBOOK.md).

**What comes out:** a live service with tested backups and a known way back.

**How to test it:** restore a backup into a disposable database with the two scripts below, following the runbook for their settings.

```bash
scripts/cluster/backup.sh <backup-directory>
scripts/cluster/restore-verify.sh <backup-file>
```

**How to roll back:** return to the previous image digest only when the database change works with old code. Migrations only go forward. Otherwise restore a verified backup into a new database and switch to it.

**What is left:** all launch gates, a restore drill, monitoring and alerts, recovery targets, a tenant export and offboarding process, terms and a privacy notice, a support contact and a first tenant.

## Open questions

1. Who hosts SafeOps, and who is on call?
2. What must be true before the owner approves launch?
3. Who is the first tenant, and does it bring data to migrate?
4. Which devices, browsers and languages must pass before launch?
5. How often will upstream BeaconHS changes be merged? The process is in [the upstream guide](../UPSTREAM-SYNC.md); no schedule is recorded.
