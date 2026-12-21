# Bun Vitest migration plan

## Status

Phase 0 passed in draft PR #21. The pinned-Chrome run https://github.com/fortytwowill/SafeOps/actions/runs/50728029716 repeated the full 531-file, 3,323-test baseline with no skips and proved the browser wrapper ran.

Phase 1 passed final-head CI in draft PR #22: https://github.com/fortytwowill/SafeOps/actions/runs/50783917034 at `8b607a9e967108e38cd61325704c9a11e9bb8ce8`. All 18 changed packages matched Node 24.18.0: 84/84 files and 781/781 tests on each runtime.

Phase 2 passed final-head CI in draft PR #23: https://github.com/fortytwowill/SafeOps/actions/runs/50794660430 at `0ead62b349a9314c3f1aa1884812bdd661fb6377`. Database, worker, sync, and all 18 web integration files passed with matching runtime counts and no opt-in skips.

Phase 3 passed final-head CI in draft PR #24: https://github.com/fortytwowill/SafeOps/actions/runs/50798479965 at `db9b64390ff15a7c8f72091c078de697c1630115`. Forms-pdf matched at 6/6 files and 34/34 tests on Bun and Node 24.18.0, with pinned-Chrome proof after each run.

Phase 4 passed final-head CI in draft PR #25: https://github.com/fortytwowill/SafeOps/actions/runs/50803764137 at `1bca8116081230942217a26d308bcb20c931dc4e`. Web matched at 356/356 files and 2,135/2,135 tests on Bun and Node 24.18.0, with pinned-Chrome proof after each run and no unexpected skips.

Phase 5 removes the temporary duplicate parity steps after that proof. All 22 Vitest package scripts use Bun. Node 24 remains for the pinned-Chrome installer, deployment scripts, image build/fallback runtime, and rollback; final Phase 5 CI and remote-gate results are recorded in its pull request.

Evidence was collected on 2026-12-20 on macOS arm64 with Bun 1.5.0 and Vitest 5.1.2. The code commit was `66fe88cd1243d1450af267ad08b0691565578f04`, with the pre-existing uncommitted ICU test edit in `apps/web/src/lib/flows/adapters/training-classes.test.ts`.

The Bun command was `bun --bun vitest run <existing flags>` from each package. A temporary worker probe reported `{"node":"v26.12.1","bun":"1.5.0"}`. The explicit Node comparison used `node ../../node_modules/vitest/vitest.mjs run <same flags>` and reported `{"node":"v26.13.1","bun":"none"}`.

Local Node 26.13.1 is outside the repository's Node 24 engine range. Its parity results are informative only. Node 24.18.0 on Linux CI is an acceptance gate.

## Phase 0 baseline evidence

- Existing-workflow run: https://github.com/fortytwowill/SafeOps/actions/runs/50723504422 at `66fe88cd1243d1450af267ad08b0691565578f04`. The Node 24.18.0 `ci` job passed in 23m18s; `deploy-dev` was skipped by its repository guard.
- Root test: 531/531 files and 3,323 collected tests passed, with 0 failures and 0 skips. This includes web 356/2,129, worker 30/119, db 55/260, and forms-pdf 6/34.
- Both opt-in database tests executed: db reported 260 passed and sync reported 34 passed.
- Native Bun runner packages reported 96 passing tests. The cluster safeguard passed 5 tests and all three shell safeguards passed.
- Both migration runs reported 107 applied, 0 pending, and RLS applied to 199 tables.
- The baseline used runner browser discovery. The phase 0 harness installs pinned `chrome-headless-shell` 140.0.7339.207 with the lockfile-pinned `@puppeteer/browsers` 3.3.3 from `node_modules`. It checks the binary version, allowlists `PUPPETEER_EXECUTABLE_PATH` for Turbo test tasks, and uses a logging wrapper to prove tests launch that browser. The pinned run passed with the same 531/531 files and 3,323 tests, no skips, and a nonempty wrapper log.

## Phase 1 parity evidence

- CI: https://github.com/fortytwowill/SafeOps/actions/runs/50779616225 at `6c15af1e1863f99561ffe97fd383a336e785913e`; image: https://github.com/fortytwowill/SafeOps/actions/runs/50779616369.
- Root Vitest: 531/531 files and 3,323/3,323 tests passed, with no failed or skipped summary lines. Web remained 356/2,129, worker 30/119, db 55/260, and forms-pdf 6/34 on Node.
- Both migration runs reported 107 applied, 0 pending, and RLS applied to 199 tables. The pinned-Chrome wrapper log was nonempty.
- Every parity header reported Node `v24.18.0`. Bun and Node counts matched for every changed package.

| Package         | Bun 1.5.0 files; tests | Node 24.18.0 files; tests |
| --------------- | ---------------------: | ------------------------: |
| `analytics`     |             4/4; 16/16 |                4/4; 16/16 |
| `auth`          |             2/2; 21/21 |                2/2; 21/21 |
| `briefs`        |             1/1; 19/19 |                1/1; 19/19 |
| `compliance`    |         16/16; 107/107 |            16/16; 107/107 |
| `crypto`        |               2/2; 6/6 |                  2/2; 6/6 |
| `design-studio` |               3/3; 7/7 |                  3/3; 7/7 |
| `email-render`  |             4/4; 80/80 |                4/4; 80/80 |
| `emails`        |             1/1; 51/51 |                1/1; 51/51 |
| `events`        |             3/3; 11/11 |                3/3; 11/11 |
| `forms-core`    |         15/15; 258/258 |            15/15; 258/258 |
| `i18n`          |             2/2; 20/20 |                2/2; 20/20 |
| `jobs`          |             5/5; 23/23 |                5/5; 23/23 |
| `office`        |             7/7; 86/86 |                7/7; 86/86 |
| `reports`       |           11/11; 37/37 |              11/11; 37/37 |
| `safeops-brand` |               1/1; 2/2 |                  1/1; 2/2 |
| `sms`           |             1/1; 21/21 |                1/1; 21/21 |
| `storage`       |             4/4; 12/12 |                4/4; 12/12 |
| `ui`            |               2/2; 4/4 |                  2/2; 4/4 |
| **Total**       |     **84/84; 781/781** |        **84/84; 781/781** |

## Phase 2 parity evidence

- CI: https://github.com/fortytwowill/SafeOps/actions/runs/50794660430 at `0ead62b349a9314c3f1aa1884812bdd661fb6377`; image: https://github.com/fortytwowill/SafeOps/actions/runs/50794660434.
- Root Vitest: 531/531 files and 3,323/3,323 tests passed, with no failed or skipped summary lines.
- Both migration runs reported 107 applied, 0 pending, and RLS applied to 199 tables. The pinned-Chrome wrapper log was nonempty.
- Sync reported 34 passed and 0 failed across 6 files. Both opt-in PostgreSQL tests executed.

| Suite                      | Bun 1.5.0 files; tests | Node 24.18.0 files; tests |
| -------------------------- | ---------------------: | ------------------------: |
| `packages/db`              |         55/55; 260/260 |            55/55; 260/260 |
| `apps/worker`              |         30/30; 119/119 |            30/30; 119/119 |
| Web PostgreSQL integration |           18/18; 67/67 |              18/18; 67/67 |

## Phase 3 parity evidence

- CI: https://github.com/fortytwowill/SafeOps/actions/runs/50798479965 at `db9b64390ff15a7c8f72091c078de697c1630115`; image: https://github.com/fortytwowill/SafeOps/actions/runs/50798479858.
- Root Vitest: 531/531 files and 3,323/3,323 tests passed, with no failed or skipped summary lines.
- The wrapper log was cleared and proven nonempty after each direct forms-pdf runtime run. PDF page-count, MediaBox, PNG-dimension, and native-image assertions passed on both runtimes.
- Prior package parity and web PostgreSQL integration parity still matched.

| Suite                | Bun 1.5.0 files; tests | Node 24.18.0 files; tests |
| -------------------- | ---------------------: | ------------------------: |
| `packages/forms-pdf` |             6/6; 34/34 |                6/6; 34/34 |

## Phase 4 parity evidence

- CI: https://github.com/fortytwowill/SafeOps/actions/runs/50803764137 at `1bca8116081230942217a26d308bcb20c931dc4e`; image: https://github.com/fortytwowill/SafeOps/actions/runs/50803764120.
- Root Vitest aggregate: 531/531 files and 3,329/3,329 tests passed on Bun. Direct Node 24.18.0 parity matched every package, for the same aggregate totals. No exclusions or unexpected skips occurred.
- Both opt-in PostgreSQL tests executed and passed. Both migration runs reported 107 applied, 0 pending, and RLS on 199 tables.
- The wrapper log was cleared and proven nonempty after each direct forms-pdf and web runtime run. Locale, timezone, PDF, PNG, and native-image assertions passed on Node 24.18.0 as well as Bun.

| Suite                      | Bun 1.5.0 files; tests | Node 24.18.0 files; tests |
| -------------------------- | ---------------------: | ------------------------: |
| `apps/web`                 |     356/356; 2135/2135 |        356/356; 2135/2135 |
| Web PostgreSQL integration |           18/18; 67/67 |              18/18; 67/67 |

Together with the Phase 1–3 tables, this covers all 22 Vitest packages. The four existing `bun test src` packages, cluster safeguard, and three CI shell safeguards also passed in the root run.

## Destination

Run every existing Vitest package with the real Vitest CLI on Bun, with full services enabled and no test exclusions. Keep root Turbo orchestration unchanged. Do not port Vitest suites to `bun test`.

## What the spike proved

- All 22 Vitest package commands ran on Bun with their existing flags.
- 19 commands exited 0 without exclusions. `packages/db` had one opt-in PostgreSQL test skipped.
- Only `apps/web`, `apps/worker`, and `packages/forms-pdf` failed. Every observed failure was an explicit missing-PostgreSQL or missing-Chrome error.
- Full Bun totals: 505/531 test files passed; 3,240/3,257 collected tests passed, 16 failed, and 1 skipped.
- With identical service exclusions, all 22 packages passed on both Bun and Node: 505/505 files and 3,240/3,241 collected tests passed, with 1 skipped on each runtime.
- The parity runs excluded 26 files: 19 PostgreSQL integration files and 7 Chrome-dependent files.
- The four existing `bun test` packages passed 95 tests with one opt-in PostgreSQL skip. The cluster safeguard passed 5 tests. All three CI shell safeguards exited 0.
- ADR 0002's earlier Zod and `vi.mock` failures did not reproduce in the 505 files that executed on Bun 1.5.0 with Vitest 5.1.2.

Files that fail before collection contribute zero tests to Vitest's totals. For example, the worker reports 118/118 tests while one file fails inside `vi.mock` before collection. These are observed counts, not totals of every declared test.

In the Bun spike, behavior after database setup remained unverified for the 19 PostgreSQL integration files. Bun browser rendering, PDF/PNG output, Bun/Node 24.18.0 parity, and coverage also remain unverified. Vitest's V8 coverage provider does not support Bun.

## Service blockers

| Blocker               | Affected tests                                                                                                           | Required unblock                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL            | 18 `apps/web` integration files, 1 `apps/worker` integration file, and opt-in tests in `packages/db` and `packages/sync` | Disposable PostgreSQL 19, CI roles, migrations, and localhost `DATABASE_URL`, `MIGRATION_DATABASE_URL`, and `SUPERADMIN_DATABASE_URL` |
| Opt-in database flags | `packages/db/src/pg-error.test.ts` and `packages/sync/src/equipment-telemetry-db.test.ts`                                | `BEACON_TELEMETRY_DB_TEST=1` and `DATABASE_OWNER_ROLE`                                                                                |
| Chrome                | 4 `apps/web` PDF files and 3 `packages/forms-pdf` files                                                                  | Pinned Chrome for Testing and `PUPPETEER_EXECUTABLE_PATH`                                                                             |
| Node version          | All acceptance parity                                                                                                    | Node 24.18.0 on Linux CI                                                                                                              |

The shell had no database URLs. The local `.env` endpoints were unreachable. No Chrome, Chromium, or Edge executable was available.

The worker integration test refuses non-localhost database URLs. Other integration tests write and delete fixture rows. `packages/db/src/pg-error.test.ts` creates tables and rolls back their transaction. Use only a disposable database and review fixture SQL before running it. Never borrow a developer or production connection.

The Dockerfile pins `chrome-headless-shell` 140.0.7339.207. The baseline run used runner browser discovery. The phase 0 harness uses the lockfile-pinned CLI, checks the browser version, and records launches through a wrapper; the baseline is not pinned-browser proof.

## Migration phases

### Phase 0: Provision reproducible CI and record a Node 24 baseline

1. Install pinned `chrome-headless-shell` 140.0.7339.207 with the lockfile-pinned `@puppeteer/browsers` 3.3.3 from `node_modules`. Check the binary version and set `PUPPETEER_EXECUTABLE_PATH` to a logging wrapper.
2. Keep `actions/setup-node` at 24.18.0. Reproduce the CI PostgreSQL 19 and Redis services, roles, and environment.
3. Apply migrations twice. Set `BEACON_TELEMETRY_DB_TEST=1` and `DATABASE_OWNER_ROLE`.
4. Allow `PUPPETEER_EXECUTABLE_PATH` in `tasks.test.env`. Run root `bun run test` with the current Node Vitest scripts and no exclusions.
5. Record fresh full-suite counts after every file collects. Confirm both opt-in database tests execute and the wrapper log proves tests launched the pinned browser.

Gate: a green Node 24.18.0 CI run with PostgreSQL, Redis, pinned Chrome, a matching browser version, a nonempty wrapper log, no exclusions, and no unexpected skips. Land this harness before changing package scripts.

Phases 1–4 must each add a temporary CI parity step on the same commit. Under `actions/setup-node` 24.18.0 and identical services, run this command from every changed package directory with identical flags:

```sh
node ../../node_modules/vitest/vitest.mjs run <same flags>
```

Record those Node counts next to the Bun CI job. The Phase 0 baseline validates the harness only; it does not satisfy same-commit parity. Remove the temporary parity steps in Phase 5 only after every package has passed the full-service Bun and Node proof.

### Phase 1: Cut over 18 packages that passed without services

Change these scripts from `vitest run` to `bun --bun vitest run`:

- `packages/analytics`
- `packages/auth`
- `packages/briefs`
- `packages/compliance`
- `packages/crypto`
- `packages/design-studio`
- `packages/email-render`
- `packages/emails`
- `packages/events`
- `packages/forms-core`
- `packages/i18n`
- `packages/jobs`
- `packages/office`
- `packages/reports`
- `packages/safeops-brand`
- `packages/sms`
- `packages/storage`
- `packages/ui`

Run the same-commit CI parity step above for every changed package. Local Node 26 is not a substitute.

Update the CI comment and ADR 0002 Node-only list in the same PR. CI must run the full root suite with all services while changed packages use Bun and remaining packages use Node.

Gate: green full CI and matching Bun/Node 24.18.0 counts for every changed package. A local root run is not a gate while local services are unavailable.

Keep `packages/ai`, `packages/appkit-feedback`, `packages/integrations`, and `packages/sync` on their existing `bun test src` scripts.

### Phase 2: Cut over `db` and `worker` after database proof

1. Run `packages/db` in full on Bun and Node 24.18.0, including the real PostgreSQL error test.
2. Run `packages/sync` with `bun test src`, including telemetry persistence. Confirm neither opt-in test skips.
3. Run the full `apps/worker` suite on Bun and Node 24.18.0 without exclusions.
4. Run the `apps/web` PostgreSQL integration subset on both runtimes. Keep the web script unchanged until Phase 4.
5. Change `packages/db` and `apps/worker` to `bun --bun vitest run`. Update CI comments and ADR 0002 in the same PR.

Gate: green full CI, no exclusions, no opt-in skips, matching Bun/Node 24.18.0 counts, and two successful migration runs.

### Phase 3: Cut over `forms-pdf` after browser proof

1. Run all `packages/forms-pdf` tests on Bun and Node 24.18.0 without exclusions, using pinned Chrome.
2. Verify PDF page counts, MediaBox values, PNG dimensions, and native image rendering, not only process exit codes.
3. Change the script to `bun --bun vitest run --no-file-parallelism`, preserving the existing flag.
4. Update CI comments and ADR 0002 in the same PR.

Gate: green full CI and equivalent generated-output assertions on both runtimes. Record fresh counts rather than treating the spike's collected totals as a complete baseline.

### Phase 4: Cut over `apps/web` last

1. Keep PostgreSQL and pinned Chrome available.
2. Run the full web suite on Bun and Node 24.18.0 without exclusions. Record fresh same-commit Node counts in the CI parity step after every file collects.
3. Preserve `--no-file-parallelism --passWithNoTests` when changing the script to `bun --bun vitest run`.
4. Check `en`, `fr-CA`, and `es-419` date/time output in representative timezones. Change product formatting only if identical cross-runtime output is required.
5. Update CI comments and ADR 0002 in the same PR.

Gate: green full CI, full web parity with no exclusions or unexpected skips, and a green root verification run.

### Phase 5: Close the runtime contract

1. Confirm all 22 Vitest packages have passed full CI on Bun with services and no exclusions.
2. Remove the temporary duplicate Node parity steps only after that proof. Finish ADR 0002 and CI comment cleanup, and remove Vitest from the Node-only list.
3. Run format, typecheck, lint, deadcode, test, build, and migrations twice on the cleaned workflow.
4. Run `remote-gate` and report `REMOTE_GATE:`, `GATE_VERDICT:`, and `LLM_SERVED:` verbatim in the Phase 5 pull request.
5. Keep `actions/setup-node` 24.18.0 for the pinned-Chrome installer and rollback, and keep the Node image. Their removal is a separate decision.

The Node image, build-time `npx` Chrome download, Node fallback runtime, and Turbo `bun.lock` hashing/`prune` are not part of this migration.

## Rollback

Revert the affected phase PR, including its script, CI comment, and ADR edits. Keep or restore `actions/setup-node` 24.18.0. Root orchestration and the lockfile do not need to change.

Node 24 remains available throughout this plan and after the first green Bun CI run. Removing it requires a separate decision after every package and CI has passed on Bun.

If a new Bun failure appears, classify it before changing tests. Fix module or mock issues at a shared config or test seam. Do not add blanket exclusions or port the suite to `bun test`.

## Phase 0–4 acceptance checklist

Phase 5 closeout evidence belongs to its own pull request and is not pre-claimed here.

- [x] Phase 0 records a complete Node 24.18.0 baseline with services and no unexpected skips.
- [x] All 22 Vitest package commands exit 0 on Bun with no exclusions.
- [x] Both opt-in PostgreSQL tests execute and pass.
- [x] All Chrome-dependent tests execute with pinned Chrome and pass output assertions.
- [x] Every phase PR records Bun and Node 24.18.0 counts side by side from same-commit CI steps with identical services after every file collects.
- [x] No unexpected skipped tests remain.
- [x] Root format, typecheck, lint, deadcode, test, and build gates pass.
- [x] Migrations pass twice.
- [x] `remote-gate` passes and reports `REMOTE_GATE:`, `GATE_VERDICT:`, and `LLM_SERVED:` verbatim.
- [x] CI comments and ADR 0002 are updated in each phase and match that phase's verified runtime.

## Spike evidence appendix

These are observed spike counts. Files that failed before collection can omit declared tests.

| Package                  | Full Bun                                   | Bun parity                       | Node parity                      |
| ------------------------ | ------------------------------------------ | -------------------------------- | -------------------------------- |
| `apps/web`               | 334/356 files; 2,053/2,064 collected tests | 334/334 files; 2,053/2,053 tests | 334/334 files; 2,053/2,053 tests |
| `apps/worker`            | 29/30 files; 118/118 collected tests       | 29/29 files; 118/118 tests       | 29/29 files; 118/118 tests       |
| `packages/analytics`     | 4/4 files; 16/16 tests                     | Same                             | Same                             |
| `packages/auth`          | 2/2 files; 21/21 tests                     | Same                             | Same                             |
| `packages/briefs`        | 1/1 files; 19/19 tests                     | Same                             | Same                             |
| `packages/compliance`    | 16/16 files; 107/107 tests                 | Same                             | Same                             |
| `packages/crypto`        | 2/2 files; 6/6 tests                       | Same                             | Same                             |
| `packages/db`            | 55/55 files; 259/260 tests, 1 skipped      | Same                             | Same                             |
| `packages/design-studio` | 3/3 files; 7/7 tests                       | Same                             | Same                             |
| `packages/email-render`  | 4/4 files; 80/80 tests                     | Same                             | Same                             |
| `packages/emails`        | 1/1 files; 51/51 tests                     | Same                             | Same                             |
| `packages/events`        | 3/3 files; 11/11 tests                     | Same                             | Same                             |
| `packages/forms-core`    | 15/15 files; 258/258 tests                 | Same                             | Same                             |
| `packages/forms-pdf`     | 3/6 files; 29/34 collected tests           | 3/3 files; 29/29 tests           | 3/3 files; 29/29 tests           |
| `packages/i18n`          | 2/2 files; 20/20 tests                     | Same                             | Same                             |
| `packages/jobs`          | 5/5 files; 23/23 tests                     | Same                             | Same                             |
| `packages/office`        | 7/7 files; 86/86 tests                     | Same                             | Same                             |
| `packages/reports`       | 11/11 files; 37/37 tests                   | Same                             | Same                             |
| `packages/safeops-brand` | 1/1 files; 2/2 tests                       | Same                             | Same                             |
| `packages/sms`           | 1/1 files; 21/21 tests                     | Same                             | Same                             |
| `packages/storage`       | 4/4 files; 12/12 tests                     | Same                             | Same                             |
| `packages/ui`            | 2/2 files; 4/4 tests                       | Same                             | Same                             |

Native Bun runner evidence:

| Command                                                    | Result                              |
| ---------------------------------------------------------- | ----------------------------------- |
| `packages/ai`: `bun test src`                              | 10 passed across 4 files            |
| `packages/appkit-feedback`: `bun test src`                 | 20 passed across 4 files            |
| `packages/integrations`: `bun test src`                    | 32 passed across 5 files            |
| `packages/sync`: `bun test src`                            | 33 passed, 1 skipped across 6 files |
| `bun test scripts/cluster/prepare-tenant-plugins.test.mjs` | 5 passed                            |
| Three CI shell safeguards                                  | All exited 0                        |

Local spike logs are ephemeral: `/tmp/safeops-bun-all.iIvAM3` and `/tmp/safeops-node-vitest.ZYOMeq`. They are historical spike evidence only; the Phase 0–4 CI evidence above is the migration acceptance evidence.

## Out of scope

- Porting Vitest suites to `bun test`.
- Changing user-facing date formats without a separate compatibility decision.
- Dependency upgrades.
- Removing Node from CI or the deployment image.
- Turbo lockfile hashing or `turbo prune` changes.
