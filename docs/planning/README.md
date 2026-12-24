# SafeOps planning documents

Checked against `fc6d823c` on 2026-12-23.

These six files are the source of truth for what SafeOps is, how it is built and what remains. Each one can be read alone. They were written from the source code. If a file and the code disagree, the code is what runs: say so and fix the file.

| File                                             | Read it when you need to know                                              |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| [PRD.md](PRD.md)                                 | What the product does, for whom, and what is out of scope                  |
| [TRD.md](TRD.md)                                 | The stack, architecture, hosting, integrations and the reasons behind them |
| [FLOW.md](FLOW.md)                               | Every module's screens, the main path, and what each action does           |
| [DESIGN-BRIEF.md](DESIGN-BRIEF.md)               | Colours, fonts, components, states and usability rules                     |
| [BACKEND-SCHEMA.md](BACKEND-SCHEMA.md)           | Tables, relationships, tenant isolation, roles and deletion                |
| [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) | What is built, what is left and how to test it                             |

## How this relates to the other docs

| Document                                                                                                                                                 | Role                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [`AGENTS.md`](../../AGENTS.md)                                                                                                                           | Rules and commands for anyone changing the code                                  |
| [`GLOSSARY.md`](../../GLOSSARY.md)                                                                                                                       | The meaning of each word, and its French and Spanish terms                       |
| [`docs/adr/`](../adr/)                                                                                                                                   | Lasting decisions. They are records, so older details in them can be out of date |
| [`docs/BACKEND.md`](../BACKEND.md), [`docs/FRONTEND.md`](../FRONTEND.md)                                                                                 | How to make a change in the code                                                 |
| [`docs/QUICKSTART.md`](../QUICKSTART.md), [`docs/PRODUCTION_RUNBOOK.md`](../PRODUCTION_RUNBOOK.md), [`docs/POSTGRES-UPGRADE.md`](../POSTGRES-UPGRADE.md) | How to run, operate and upgrade                                                  |
| [`docs/UPSTREAM-SYNC.md`](../UPSTREAM-SYNC.md)                                                                                                           | How to merge changes from BeaconHS                                               |
| [`docs/archive/`](../archive/)                                                                                                                           | Finished work, kept as a record                                                  |

`docs/IMPLEMENTATION_PLAN.md` (underscore) is not part of this set. It is an upstream BeaconHS file: a historical plan with old versions, phases and status marks. SafeOps leaves it as it is, so upstream merges stay simple. [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) (hyphen) is the current SafeOps plan, checked against the code.

Other files that came from upstream, such as the runbook, the integrity audit and the design notes in `docs/`, are also kept close to their original text. That is why some differences below are listed and not fixed.

## Consistency check

### Where documents or code disagree

| Topic                 | One source says                                                                                 | Another source shows                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tenant link audit     | `docs/TENANT_RELATIONAL_INTEGRITY.md`: 196 tables, 22 single-column links, 42 file columns      | `packages/db/src/schema`: 205 tables; `packages/db/src/__snapshots__/tenant-relational-integrity.test.ts.snap`: 21 links; `packages/db/src/attachment-integrity.ts`: 45 file columns |
| Drizzle snapshot      | `packages/db/drizzle/meta/0029_snapshot.json`: 192 tables, including `people_assignments`       | `packages/db/src/schema`: 205 tables. Check the output of `bun run db:generate` with care, because it compares with this snapshot                                                    |
| Built-in reports      | `packages/db/src/rls.ts` allows shared reports with an empty `tenant_id`                        | `packages/db/src/schema/reports.ts` makes `tenant_id` required, and each tenant gets its own copies                                                                                  |
| Better Auth version   | `packages/db/src/schema/core.ts` comments: 1.6.x                                                | `packages/auth`: 1.7.31 is installed                                                                                                                                                 |
| Queue schedules       | `docs/adr/0004-move-queues-to-the-bullmq-postgresql-backend.md`: the old `repeat` API           | `packages/jobs/src/queues/scheduled.ts`: Job Schedulers, since ADR 0011                                                                                                              |
| Local database volume | `docs/QUICKSTART.md`: `postgres-data`, four roles                                               | `docker-compose.yml`: `postgres19-data`; `scripts/cluster/provision.sql`: five roles                                                                                                 |
| Upstream plan         | `docs/IMPLEMENTATION_PLAN.md`: Next.js 16.2, Tailwind 3, TypeScript 5.6, file storage not wired | The code: Next.js 16.4.6, Tailwind 4, TypeScript 6, working storage                                                                                                                  |

### What is missing to build without guessing

- Launch scope and feature priority.
- A production host, region and SafeOps deployment files.
- Speed and accessibility targets.
- A browser test for the main path.
- The way to create the first production super-admin.
- A process for tenant export, offboarding and full deletion.

### What is still open for the owner

The full lists are at the end of each file. These decide the next steps:

1. Where will SafeOps be hosted, and where must data stay?
2. Who is the first customer, and what do they need on day one?
3. Is multi-factor login required before launch?
4. Will queues move to PostgreSQL ([ADR 0004](../adr/0004-move-queues-to-the-bullmq-postgresql-backend.md))?
5. How long must safety and audit records be kept?
6. Who will review the French and Spanish?
7. Should an empty incident draft notify the safety team?

## Keeping these files current

When the app changes, update the matching document in the same pull request. Update its "Checked against" line when you have checked the whole file again. Record build status only in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md).
