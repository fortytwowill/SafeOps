# AGENTS.md

## Mission

SafeOps is a modified AGPL-3.0-or-later fork of BeaconHS, a live multi-tenant Health, Safety & Environment platform for industrial sites. Preserve HSE behaviour, tenant isolation (row-level security), audit trails, data integrity and legal notices. Leave the app more coherent than you found it.

## Source of truth

The planning documents in `docs/planning/` describe the product and the code. `docs/planning/README.md` is their index.

- `docs/planning/PRD.md`: read before adding, removing or changing the scope of a feature.
- `docs/planning/TRD.md`: read before changing the stack, a service, an integration or the hosting shape.
- `docs/planning/FLOW.md`: read before changing a screen, route or user path.
- `docs/planning/DESIGN-BRIEF.md`: read before changing how something looks or behaves in the interface.
- `docs/planning/BACKEND-SCHEMA.md`: read before changing a table, relationship, role, permission or deletion rule.
- `docs/planning/IMPLEMENTATION-PLAN.md`: read before choosing the next piece of work.

Rules:

- Read the matching file before a change, and update it in the same pull request.
- If a file and the code disagree, the code is what runs. Say so and fix the file.
- Build status lives only in `docs/planning/IMPLEMENTATION-PLAN.md`.
- `docs/IMPLEMENTATION_PLAN.md` (underscore) is upstream history, not the current plan. Do not edit it or plan from it.

## Read order

1. `GLOSSARY.md` for terms and the French and Spanish terminology table.
2. The file in `docs/planning/` that matches the change (see "Source of truth").
3. `docs/adr/` for decisions (start with 0001, the fork policy).
4. `docs/BACKEND.md` or `docs/FRONTEND.md`, whichever matches the change.
5. `docs/UPSTREAM-SYNC.md` before merging from upstream.

## Fork rules

- SafeOps is pinned at upstream commit `abe32fe4c2d48fee740b88b0756f11c46f58535d` (2026-12-03) of `braedonsaunders/beaconhs`.
- The GitHub repository is `fortytwowill/SafeOps` (ADR 0012). Keep the root package name `beaconhs`, the `@beaconhs/*` package scope, database role names, environment variable names and upstream identifiers.
- Put SafeOps logic in new files or in one choke point many callers already use. Keep edits to upstream files small.
- Never edit `packages/i18n/src/messages/{en,fr,es}.json`. SafeOps translations are overlays in `packages/i18n/src/messages/safeops/`.
- Never rename `BeaconHS` inside a catalogued English literal: catalogue keys are hashes of the English text, so the edit breaks the key. The brand seam renders the product name.
- New SafeOps strings get their key in all three overlays in the same commit.
- Docs move with the change: update this file, `docs/BACKEND.md` or `docs/FRONTEND.md` when a command, rule or convention changes, and the matching file in `docs/planning/` when the product, stack, screens, look, data or status changes.

## Commands

- Runtime: Bun 1.5.0 is the package manager and runs the web app, worker, and Vitest packages. Node 24 LTS (`.nvmrc`) remains for the pinned-Chrome installer, deployment scripts, image build/fallback runtime, rollback, and paths listed in `docs/adr/0002-run-on-bun-with-documented-node-only-paths.md`. Kiri runs local services. PostgreSQL is 19.
- Install: `bun install`. CI and the image use `--frozen-lockfile`.
- Env: copy `.env.example` to `.env`. Bun does not load `.env` by itself; the root `dev` and `db:*` scripts pass `--env-file`.
- Containers: run on **Kiri** (<https://runkiri.com/>), never Docker Desktop, Colima or OrbStack: `kiri compose …` instead of `docker compose …`, and `kiri run|ps|exec|logs|build|pull|images`. The compose file keeps its standard name, `docker-compose.yml`, which `kiri compose` reads. If `kiri` fails, start its daemon (`kiri daemon`) or app; do not fall back to another engine. CI runs on GitHub runners and keeps `docker compose`.
- Local services: `kiri compose --profile local-db up -d` (PostgreSQL 5433, Redis 6380, MinIO 9000/9001, Mailpit 1025/8025). Override a busy port with `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`, `MINIO_HOST_PORT`, `MINIO_CONSOLE_HOST_PORT`, `MAILPIT_SMTP_HOST_PORT`, `MAILPIT_UI_HOST_PORT`.
- Database: `bun run db:migrate` (run it twice; the second run applies nothing), `bun run db:seed`, `bun run db:generate`, `bun run db:studio`.
- Dev: `bun run dev` (web on 3000, worker, scheduler registration).
- Gates: `bun run format:check`, `typecheck`, `lint`, `deadcode:check`, `test`, `build`. Targeted: `bun run --filter @beaconhs/web typecheck`.
- `bun run build` needs `NODE_ENV` unset or `production`. A leaked `NODE_ENV=development` breaks the Next build.
- Seeded super-admin: `admin@beaconhs.local`; sign in with a magic link. In development the link arrives in Mailpit (`http://localhost:8025`).

## Done rule

- Before you call a code change done, run the six gates above and the migrations twice, then `remote-gate --base <previous branch tip>` from a clean tree.
- Report observed results: the `REMOTE_GATE:`, `GATE_VERDICT:` and `LLM_SERVED:` lines verbatim. Exit codes 2 to 5 are not a pass.
- Never claim a check you did not run. Say what you skipped and why.
- End with a short checklist: what changed, what you verified, what remains risky, bugs you found and fixed.

## Git

- Work on feature branches and open draft pull requests. Never commit on `main`, never push `main`, never force-push.
- Every `gh pr` command passes `--repo fortytwowill/SafeOps`; without it `gh` targets the upstream repository.
- One focused commit per behaviour. Do not revert or reformat files you did not intend to touch; inspect `git status --short` first.
- Branches are stacked. Fix a lower branch by committing there and merging it forward; no rebase.

## Safety

- No destructive SQL (`DROP`, bare `DELETE`, `TRUNCATE`) without showing the exact statement and getting approval.
- No production change without written owner approval.
- No secrets, tokens or `.env` values in code, docs or logs.
- List new packages and get approval before installing them.
- Never bypass RLS to make something work; fix the context, schema or policy.

## Upstream engineering rules

These are BeaconHS's own rules, kept as upstream wrote them (commands changed to Bun). Where they conflict with the sections above, the sections above win.

### Non-Negotiable Engineering Rules

1. All code is to be clean cutover -> leave no legacy code. Do not preserve obsolete paths, compatibility shims, deprecated APIs, or duplicate flows unless a safe production migration requires a temporary step. Database migrations must preserve live data and support the rolling deployment.
2. All features shipped should be complete production-grade code, no stubs, placeholders, mock implementations, TODO-driven behavior, fake data paths, or "wire it later" branches.
3. If you see a bug or issue when doing something, stop and fix it even if unrelated. If it is too large to fix safely in the current pass, clearly flag it before continuing.
4. Ensure that before you build something new, there is no duplicate thing already built. Search first, inspect nearby modules, and reuse the existing system where it fits.
5. Always unify existing systems and abstract shared behavior when it reduces real duplication or reconciles competing implementations.
6. No dead code, duplicate implementations, abandoned files, unused exports, stale routes, or shadow systems. Always immediately flag and clean up dead or duplicate code.
7. Keep the in-app user guide truthful. Whenever you add, change, remove, or rename a user-facing feature, route, button, or flow, update the matching manual article(s) in `apps/web/src/lib/manual/content/*` (and add a new article for a new module) in the same change. If the change moves or renames anything a guided tour points at, update the walkthrough steps in `apps/web/src/lib/walkthroughs/registry.ts` too. See "In-app user guide & walkthroughs" below.
8. ALWAYS ensure CI is green before you consider work done — never push code that fails a gate. Before committing/pushing, run the full CI gate set locally and make every one pass: `bun run format:check`, `bun run typecheck`, `bun run lint`, `bun run test`, `bun run deadcode:check`, and `bun run build`. Formatting (`prettier`), linting, typecheck, and tests are non-negotiable — a red pipeline blocks the hard cutover. If you push and CI goes red, drop everything and fix it immediately in a follow-up commit. Do not disable, `--no-verify`, skip, or `eslint-disable`/`ts-ignore` your way around a failing gate to make it pass; fix the underlying issue. Capture each gate's own exit code (don't pipe to `tail` and read `$?`).

## Repo Map

- `apps/web`: Next.js 16 App Router app. UI, route handlers, server actions,
  authenticated app shell, public login/kiosk/verification pages.
- `apps/worker`: BullMQ worker and scheduler for PDFs, email, notifications,
  scheduled reports, compliance scans, briefs, and inbound data sync.
- `packages/db`: Drizzle schema, migrations, RLS policy installer, seed data,
  canonical templates, DB client helpers.
- `packages/tenant`: request context, tenant-scoped DB executor, permission and
  scope helpers.
- `packages/auth`: Better-Auth server/client configuration.
- `packages/forms-core`: form schema, field registry, validation, formula,
  conditional logic, scoring, automation primitives.
- `packages/forms-pdf`: server-side PDF rendering helpers.
- `packages/ui`: shared React components and styling primitives.
- `packages/compliance`: unified compliance evaluation/materialization.
- `packages/reports`: built-in reports, custom query/run/filter/cadence logic.
- `packages/jobs`: BullMQ queue definitions and Redis connection.
- `packages/events`: module event fan-out into notifications/jobs.
- `packages/storage`: S3-compatible storage client for MinIO/R2.
- `packages/appkit-feedback`: in-app product issue reporter engine
  (PII-safe GitHub filing). Host UI lives in the web app.
- `packages/ai`, `packages/audit`, `packages/emails`, `packages/sync`,
  `packages/integrations`: supporting platform packages.
- `packages/etl`: optional company-specific package in authorized local
  checkouts only. It is Git-ignored and excluded from the public workspace and
  lockfile; install and run it independently.
- `docs/QUICKSTART.md`: local setup details.
- `docs/IMPLEMENTATION_PLAN.md`: upstream product history, not the current plan;
  use `docs/planning/IMPLEMENTATION-PLAN.md` for status.

## Architecture Rules

- This is a Bun/Turbo workspace. Prefer workspace packages over local copies.
- Use TypeScript strictly. The base config enables `strict`,
  `noUncheckedIndexedAccess`, `noImplicitOverride`, and related checks.
- Use Drizzle for database access. Do not add ad hoc SQL unless it is the right
  tool for a migration, policy, or query Drizzle cannot express cleanly.
- Tenant-scoped app data must run through `ctx.db(...)` from
  `requireRequestContext()` / `getRequestContext()` so Postgres RLS is applied.
- Only use root `db` with an explicit `withSuperAdmin`, `withTenant`, or
  transaction that sets the needed RLS config, and only when that scope is
  intentional.
- Every tenant table needs `tenant_id`, RLS coverage in `TENANT_SCOPED_TABLES`,
  and an idempotent migration path.
- Use schema helpers in `packages/db/src/schema/_helpers.ts` for IDs,
  timestamps, soft deletes, tenant FKs, and typed JSON conventions.
- Server mutations should check permissions with `assertCan`, write audit
  records with `recordAudit`, and revalidate affected paths.
- Keep module-specific business logic near its module until there is a proven
  shared abstraction. When multiple modules do the same thing, unify them in a
  package or shared component.
- Prefer existing queue/event/storage/report/compliance/form primitives over
  inventing new parallel systems.

## Web App Conventions

- Authenticated pages live under `apps/web/src/app/(app)`.
- Public pages live outside that group: `login`, `kiosk`, `verify`, API auth
  routes, manifest, etc.
- The authenticated layout forces dynamic rendering, resolves tenant context,
  gets unread notifications, resolves sidebar navigation, and renders
  `AppShell`.
- Navigation comes from `apps/web/src/lib/nav/registry.ts` plus tenant saved
  overrides. Add modules there instead of hardcoding sidebar entries.
- Use the existing page shells from `apps/web/src/components/page-layout.tsx`:
  `PageContainer`, `ListPageLayout`, `DetailPageLayout`, and `WizardLayout`.
- Use `@beaconhs/ui` for buttons, inputs, cards, tables, badges, drawers,
  popovers, rich text, uploaders, signatures, skeletons, and page headers.
- Use `lucide-react` icons; keep operational UI dense, calm, and scannable.
- Styling is Tailwind with class-based dark mode via `.dark`. Preserve light and
  dark states when changing UI.
- NON-NEGOTIABLE: every table or list of records — module list pages,
  detail-page sub-tables, dashboards, cockpit work lists, admin tables —
  ships with search, relevant filters, and pagination. URL-driven via the
  shared primitives (`parseListParams`, `SearchInput`, `FilterChips`,
  `SortableTh`, `Pagination`, or the prefixed sub-table param pattern on
  multi-table pages). Never render an unbounded or unsearchable table.
- CSV/PDF/export routes should audit exports and respect tenant context.

## Data, Auth, and Permissions

- `getRequestContext()` in `apps/web/src/lib/auth.ts` is the main request entry.
  It resolves the active tenant, membership, super-admin state, permissions,
  and provides the tenant-bound DB helper.
- `RequestContext` and permission helpers live in `packages/tenant`.
- Super-admin can view tenants, but app data should still be intentionally
  tenant-bounded unless the feature is truly cross-tenant admin.
- Permissions use strings with wildcard support, e.g. `incidents.*`.
- Mutations should be explicit about the permission they require.
- Better-Auth tables are global; most SafeOps module tables are tenant-scoped.

## Database and Migrations

- Drizzle schema files live in `packages/db/src/schema` and are re-exported from
  `packages/db/src/schema/index.ts`.
- Migrations live in `packages/db/drizzle`.
- After adding or changing tenant-scoped tables, update
  `packages/db/src/rls.ts` so RLS policies are installed.
- Keep migrations idempotent where the existing migration style allows.
- Seed data lives in `packages/db/src/seed.ts` and related seed helpers.
- Never bypass RLS to "make it work"; fix the context, schema, or policy.

## Workers and Background Jobs

- Worker entrypoints are in `apps/worker/src/index.ts` and
  `apps/worker/src/scheduler.ts`. The scheduler is a one-shot that registers
  repeatable jobs in Redis and exits; the worker `dev` script runs it before
  starting the worker.
- Queue definitions live in `packages/jobs`; do not create one-off queue names.
- Worker handlers live under `apps/worker/src/workers`.
- Shared worker logic belongs in `apps/worker/src/lib` or a package when used by
  web and worker code.
- Jobs that mutate tenant data must establish the correct tenant/RLS context.

## Forms, Compliance, Reports, and Modules

- The form engine is central: schema and logic are in `packages/forms-core`;
  designer/filler UI lives in the web app.
- Compliance is unified through `compliance_obligations`, `compliance_audience`,
  `compliance_dispatches`, and `compliance_status`; use
  `@beaconhs/compliance` instead of per-module compliance copies.
- Reports are unified through `packages/reports` and the `/reports` web module.
- Before adding a native module, verify it cannot be a configuration of forms,
  compliance, reports, data sources, or an existing module.
- If two routes or packages solve the same product concept, consolidate them.

## In-app User Guide & Walkthroughs

- The platform ships a built-in, permission-aware user manual at `/help`,
  written in plain language for non-technical construction trades workers.
- Articles are code: `apps/web/src/lib/manual/content/*` (typed by
  `apps/web/src/lib/manual/types.ts`, assembled in
  `apps/web/src/lib/manual/registry.ts`). Visibility gates mirror the nav
  registry's permissions so people only see help for features they can open.
- The AI assistant reads the same registry via the `search_user_guide` /
  `read_user_guide` tools — a stale article means the assistant gives wrong
  instructions, not just a stale page.
- Guided tours (spotlight walkthroughs) are defined in
  `apps/web/src/lib/walkthroughs/registry.ts`; per-tenant role/auto-start
  config lives in `walkthrough_settings` and is edited at
  `/admin/walkthroughs` (with Preview). Steps target
  `data-walkthrough="..."` attributes and stable `a[href="..."]` selectors —
  keep those attributes when refactoring the components they sit on.
- MANDATORY: any change to user-facing UI or flows updates the affected
  manual articles and walkthrough steps in the same commit. New module =
  new article (+ tour if it's a frontline task). Removed/renamed feature =
  article and steps updated. Manual style: short sentences, numbered steps,
  bold the exact button labels, no jargon.

## Quality Bar

- Production-grade means permissions, validation, empty/loading/error states,
  audit logs, tenant isolation, persistence, revalidation, and tests or focused
  verification where the risk justifies it.
- No fake success paths. If an external service is missing, surface a real
  configuration error or graceful disabled state.
- No silent data corruption. Validate inputs with existing schemas/utilities or
  add a shared validator.
- No unreachable UI. Add navigation, permissions, and route handling together.
- No orphaned schema. UI, actions, seed/migration/RLS, and worker/report hooks
  should land as one complete change when the feature requires them.
- Keep accessibility and responsive behavior intact. The app is used in the
  field, often on tablets and small screens.

## Search First Checklist

Before implementing a new feature or helper:

- Search route names, table names, package exports, and UI labels with `rg`.
- Check `apps/web/src/components`, `packages/ui`, and nearby module folders.
- Check `packages/forms-core`, `packages/compliance`, `packages/reports`,
  `packages/events`, and `packages/jobs` for existing primitives.
- Check `packages/db/src/schema` for existing tables or JSON shapes.
- Check `apps/web/src/lib/nav/registry.ts` before adding navigation.
- If you find duplication, clean it up as part of the change instead of adding
  another layer.
