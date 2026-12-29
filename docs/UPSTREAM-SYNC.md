# Syncing upstream BeaconHS into SafeOps

Upstream: `https://github.com/braedonsaunders/beaconhs` (remote `upstream`). Fork: `fortytwowill/SafeOps` (remote `origin`). Never rebase or squash; always merge. Pass `--repo fortytwowill/SafeOps` to every `gh pr` command, because `gh` otherwise targets upstream.

## Steps

1. `git fetch upstream --no-tags`.
2. `git switch -c integration/upstream-<YYYY-MM-DD> main`.
3. `git merge upstream/main`. Resolve conflicts with the table below.
4. Run the six gates (`bun install --frozen-lockfile`, `bun run format:check`, `typecheck`, `lint`, `deadcode:check`, `test`, `build`) and the migrations twice (`cd packages/db && bun src/migrate.ts`).
5. The guard tests (brand, hex, format, copy audit, coverage) list every new upstream string, colour or formatter that needs SafeOps treatment. Fix each one in SafeOps-owned files or seams.
6. Push the branch and open a draft PR to `main`. The owner merges. Never push `main`.

## Conflict rules

| Path                                                                                                                                   | Rule                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `apps/worker/build.mjs`, `scripts/ci/verify-worker-report-runtime.mjs`, `scripts/launchers/*` | keep deleted; port override and patch changes into root `package.json`; run `bun install`                                                                          |
| `package.json` scripts, `Dockerfile`, `docker/entrypoint.sh`, `docker-compose.yml`, `.github/workflows/ci.yml`                         | keep ours, then port the upstream intent by hand                                                                                                                   |
| `AGENTS.md`, `CLAUDE.md`, `README.md`                                                                                                  | keep ours; port upstream rule changes into "Upstream engineering rules"                                                                                            |
| `apps/web/src/components/brand-logo.tsx`, brand icons, the `brand-in` keyframes in `globals.css`                                       | keep ours                                                                                                                                                          |
| `deploy/k8s/app/collabora-branding.js` accent colours                                                                                  | keep ours (ADR 0007 colour map)                                                                                                                                    |
| `packages/i18n/src/messages/{en,fr,es}.json`, `packages/db/drizzle/*`                                                                  | take upstream's                                                                                                                                                    |
| `apps/web/src/i18n/client-message-keys.ts`                                                                                             | regenerate: `bun run --filter @beaconhs/web i18n:client-messages`                                                                                                  |
| `apps/web/src/lib/manual/content/*` changed by both sides                                                                              | merges cleanly; rename the article key in `messages/safeops/{en,fr,es}.json` to `systemMessageKey` of the merged body and add upstream's new text in each language |

A SafeOps migration is numbered after upstream's highest. On conflict, renumber ours.
