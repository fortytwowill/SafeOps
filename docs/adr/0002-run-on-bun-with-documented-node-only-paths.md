# Run on Bun, with documented Node-only paths

## Why

SafeOps uses Bun 1.5.0 as package manager and, where it works, as runtime. One tool for install, scripts and the web and worker processes keeps the toolchain small and matches the sibling projects. Every place that does not work on Bun keeps the upstream Node command, and is listed here with the observed reason.

Conversion: `bun pm migrate` converted `pnpm-lock.yaml`; workspaces, overrides and `patchedDependencies` moved into the root `package.json`. `bunfig.toml` sets `env = false` (Bun never auto-loads `.env`; scripts pass `--env-file` where upstream's Node scripts did), `linker = "hoisted"` and a one-day `minimumReleaseAge`.

Bun cannot express pnpm's "remove this dependency" override (`'-'`). The four such overrides (`sass` under three parents, `@napi-rs/canvas` under `pdfjs-dist`) were deleted. The lockfile still resolves with no `sass` entry and one `@napi-rs/canvas` version (1.0.2); CI checks both in the step "Lockfile keeps upstream's removal overrides".

## Observed results (macOS arm64, Bun 1.5.0, Node 26.13.1, PostgreSQL 16 for this step)

| Gate                               | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1 install                         | `bun install --frozen-lockfile`: 1,683 packages, no changes. All four patches are present in `node_modules` (pagedjs exports, appkit-pdf rotation, appkit-reports files, next compression). 6 install scripts blocked (`@parcel/watcher`, `@swc/core`, `unrs-resolver`, `@sentry/cli`, `core-js@2`, `es5-ext`); no gate needed them, so `trustedDependencies` stays empty.                                                                                                                                                                                        |
| G2 static                          | `format:check`, `typecheck` (27 tasks), `lint` (0 errors, 4 existing warnings) and `deadcode:check` all pass with `bun --bun`.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| G3 vitest                          | **Fails under `bun --bun vitest`**: 119 of 348 web test files and files in 8 other packages fail with `TypeError: undefined is not an object (evaluating 'z.record')` (`import { z } from 'zod'` resolves to an object without members) and `vi.mock` factory errors. Fallback applied: every vitest script is back to upstream's `vitest run …` (Node runs vitest). Result: 520 test files and 3,274 tests, the same totals as the upstream baseline CI run. 8 PDF test files (21 tests) fail on this host only because no Chrome is installed; they pass in CI. |
| G4 node:test                       | `bun test src` in `ai` (8), `appkit-feedback` (20), `integrations` (32), `sync` (34) and `bun test scripts/cluster/prepare-tenant-plugins.test.mjs` (5): 99 tests, the same as the baseline.                                                                                                                                                                                                                                                                                                                                                                      |
| G5 database                        | `bun run migrate` twice: 107 applied, 0 pending on the second run. `bun run seed` exits 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| G6 build                           | `bun run build`: exit 0; `apps/web/.next/standalone/apps/web/server.js` exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| G7 web                             | `bun scripts/start-standalone.mjs` serves `/login` (200) and `/api/health/ready` (200, `{"status":"ready"}`). `/api/health` does not exist upstream (404). A signed-in session reaches `/dashboard` (200, tenant "Acme Industrial"); the magic-link token was written to the database with better-auth's own hash, because a production build queues auth mail for the worker and the worker refuses non-public SMTP hosts, so Mailpit cannot receive it. No server error logged.                                                                                 |
| G8 dev                             | `bun run dev`: web on :3000 (Turbopack) served `/login` and showed an edit within 4 s; `[scheduler] registering…` then `[worker] starting beaconhs worker…` logged.                                                                                                                                                                                                                                                                                                                                                                                               |
| G9 worker                          | `bun apps/worker/src/index.ts` consumed queues and ran `✔ scheduled#repeat:tick-…` jobs; SIGTERM logged `draining active jobs…` and exited 0. `bun apps/worker/src/scheduler.ts` registered the repeat jobs and exited 0. An outbox email job was consumed and failed with the expected `Email delivery is not configured` (no platform provider in a fresh database). A password-reset mail reaching Mailpit was **not** observed: see G7.                                                                                                                       |
| G10 PDF, G11 image, G12 time zones | GitHub Actions on Linux (pull request 3): the `Dockerfile` time zone assertion passes (the image builds); the image smoke migrates (`107 applied, 0 pending`), creates the bucket, starts web (`/api/health/ready` returns `{"status":"ready"}`, `/login` 200) and worker (`[worker] starting`), the scheduler exits 0, and the worker image prints a PDF (`%PDF-`, 8,840 bytes).                                                                                                                                                                                 |

## CI on Linux (Bun 1.5.0 + Node 24.18.0 + PostgreSQL 16)

The `ci` job passes every step with Bun: `bun install --frozen-lockfile`, the lockfile override check, `format:check`, `typecheck`, `lint`, `deadcode:check`, the host-safeguard tests, both migrations, `bun run test` and `bun run build`. Totals equal the upstream pnpm baseline run on the same commit: 520 vitest files, 3,274 vitest tests and 99 `node:test`/`bun test` tests.

## Phase 1 runtime update

The 18 packages listed in `docs/archive/BUN-VITEST-MIGRATION.md` now run real Vitest with `bun --bun vitest run`. The G3 table above records the original failed spike, not the current scripts. Full-service same-commit Node 24.18.0 parity is the acceptance gate for this phase.

## Phase 2 runtime update

`packages/db` and `apps/worker` now run real Vitest with `bun --bun vitest run`. `packages/sync` keeps its existing `bun test src` script with telemetry persistence enabled. CI runs both changed suites on Bun and Node 24.18.0, and runs all 18 web PostgreSQL integration files on both runtimes while the web script remains on Node until Phase 4.

## Phase 3 runtime update

`packages/forms-pdf` now runs real Vitest with `bun --bun vitest run --no-file-parallelism`. CI runs the complete suite on Bun and Node 24.18.0 with pinned Chrome. The same assertions cover PDF page counts and MediaBox values, PNG dimensions, and native image rendering on both runtimes.

## Phase 4 runtime update

`apps/web` now runs real Vitest with `bun --bun vitest run --no-file-parallelism --passWithNoTests`. All 22 Vitest package scripts use Bun. Phase 4 acceptance requires full web runs on Bun and Node 24.18.0 with pinned Chrome and side-by-side counts. Locale coverage checks semantic date/time fields for `en` and the app locales `fr` and `es`, which map to `fr-CA` and `es-419`, across representative timezones and DST seasons while allowing ICU punctuation to differ. Phase 5 removes Node parity after that proof.

## Phase 5 runtime update

All 22 Vitest packages passed full-service CI on Bun 1.5.0 with no exclusions. At Phase 4 head `1bca8116`, same-commit Node 24.18.0 parity passed for every package: 531 files and 3,329 tests on each runtime in aggregate. Both opt-in PostgreSQL tests executed, migrations passed twice, and pinned-Chrome assertions passed. Phase 5 removes the temporary duplicate parity steps. Node 24.18.0 remains for the installer, deployment, image, and rollback paths below; removing it is a separate decision.

## Node-only paths

- **Pinned-Chrome installer in CI**: `.github/workflows/ci.yml` invokes `@puppeteer/browsers` with Node 24.18.0.
- **Deployment scripts**: `.github/workflows/deploy-dev.yml` installs Node 24.18.0 and runs `node scripts/cluster/prepare-tenant-plugins.mjs`.
- **Node stays installed in the image** (base is the Node bookworm image): the build-time Chrome download uses `npx`, and Node is the fallback runtime.
- Turborepo 2.10.5 prints a warning that it cannot parse `bun.lock` ("Could not resolve workspace", `@vue/server-renderer@3.5.39` override entry). Turbo still runs every task; only lockfile-based hashing and `turbo prune` are unavailable. The Dockerfile does not use `turbo prune`.

## Other facts

- `bun.lock` replaces `pnpm-lock.yaml`, so the review gate's dependency scan treats all 1,683 packages as new. It reports 54 advisories on versions that upstream already pinned (three critical: `better-auth@1.6.23` GHSA-965c-763c-88jm, fixed in 1.7.7; `cross-spawn`; `vite@8.1.6`, fixed in 8.1.7) and fails `static (deps)`. `bun audit` lists 52 vulnerabilities in total. This change updates no dependency version; the fix is a separate dependency-update branch.

- Local services: Kiri hangs when a container bind-mounts a path under `~/Documents`. On this machine the compose file was run from a copy in `/tmp` for that reason. The repository's `docker-compose.yml` is unchanged except for overridable host ports.
- French time text differs between ICU versions (`07:00` on Bun 1.5.0, `07 h 00` on Node 26). Tests pin locale, date, time, and timezone semantics with anchored patterns while allowing observed ICU separators to differ. Time zone rules agree (`America/Edmonton` at 2027-01-15T12:00Z is 06:00 on both).

## Consequences

- The orchestrating root scripts (`build`, `lint`, `typecheck`, `test`, `dev`) never use `bun --bun`: that flag replaces `node` for every child process and would break the Node-only paths. Migrated package test scripts invoke it directly. Standalone tools (`prettier`, `knip`, and each package's `tsc`, `eslint` and `next` command) also run with `bun --bun`.
- A new tool that fails only on Bun keeps its upstream command and is added to the list above.
- The worker image runs TypeScript source (`apps/worker/src`) from `/worker`; the esbuild bundle step and its verifier script were removed.
