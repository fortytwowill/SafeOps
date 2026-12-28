# Quick start

## Prerequisites

- **Node 24 LTS** — any 24.x from 24.18 up (`node -v`). `.nvmrc` pins the
  exact version CI uses; with nvm, `nvm install` picks it up. nvm is optional.
- **Bun 1.5** — <https://bun.sh/docs/installation>. Bun is the package manager and runs
  the web app and worker. Node 24 stays available for tools that run on Node.
- **Kiri** — <https://runkiri.com/download/>; `kiri compose version` must print a
  version. `kiri compose` reads the repo's `docker-compose.yml`. If `kiri` fails,
  start its daemon (`kiri daemon`).
- **Chrome, Chromium or Edge** for PDF export (incidents, certificates,
  reports). SafeOps finds them in their standard install locations on Linux,
  macOS and Windows. Without one, install a headless Chrome and point
  `PUPPETEER_EXECUTABLE_PATH` in `.env` at the path it prints:

  ```bash
  npx @puppeteer/browsers install chrome-headless-shell@stable --path ~/.cache/chrome-headless-shell
  ```

## Manual local setup

```bash
# 1. Prereqs (see above)

# 2. Install dependencies
bun install

# 3. Configure env
cp .env.example .env
#    Then set BETTER_AUTH_SECRET and ATTACHMENT_CAPABILITY_SECRET in .env, each to its
#    own `openssl rand -base64 32` value
# (the local defaults work against the compose services below)

# 4. Bring up local infra
kiri compose --profile local-db up -d  # postgres:5433, redis:6380, minio:9000/9001, mailpit:8025

# 5. Set up the database
bun run db:migrate       # apply migrations + install RLS policies
bun run db:seed          # creates a super-admin + a 'demo' tenant with built-in roles

# 6. Run the app
bun run dev              # registers scheduled jobs, then runs web (3000) + worker
```

Then open:

- App: <http://localhost:3000>
- Mailpit (catches outbound email): <http://localhost:8025>
- MinIO console: <http://localhost:9001> (login `beaconhs` / `beaconhs-dev-secret`)

`bun run dev` loads the root `.env`, then registers repeating jobs (such as
compliance scans, digests, and scheduled reports) in Redis before starting the
web app and worker in watch mode. `bun run db:migrate` and `bun run db:seed` also load
the root `.env`. Shell-exported variables take precedence. `BETTER_AUTH_SECRET`
and `ATTACHMENT_CAPABILITY_SECRET` must be set, each to its own
`openssl rand -base64 32` value; `.env.example` leaves them empty. A deployed
instance refuses to use a `change-me…` value from an older `.env.example`.

> Postgres is on **5433** and Redis on **6380** so they don't collide with
> common local services. `.env.example` already uses those ports. Maintainers
> with an existing `.env` that points at an external Postgres cluster can run
> `kiri compose up -d` without the `local-db` profile and keep using that
> database.
>
> Fresh local Postgres volumes provision the roles automatically: the DML-only
> app login, the auth login, the BYPASSRLS maintenance login, a migration-only
> login, a backup login, and a NOLOGIN object owner. If your `postgres-data`
> volume predates one of these roles, back it up and run `scripts/cluster/provision.sql` as that
> volume's existing PostgreSQL superuser before using the current `.env`.

Maintainers using the shared dev PG cluster should keep their real `.env`
`DATABASE_URL` pointed at that cluster and start only the supporting services:

```bash
kiri compose up -d
bun run dev
```

Containers are named after the Compose project (the checkout folder by default),
so several checkouts can share a machine. Only one of them can publish the
ports above at a time; pass `-p <name>` to keep their containers and volumes
apart.

## Optional: in-browser Word and PowerPoint editor

Editing documents and building or playing slideshow lessons runs in Collabora
Online, a separate ~1.9 GB image that is not started by default. Start it with
its profile; `.env.example` already points the app at it:

```bash
kiri compose --profile local-db --profile collabora up -d
```

Without it, those editors show as unavailable and the rest of the app works
normally.

## Default super-admin

After `bun run db:seed`, sign in as `admin@beaconhs.local`. Use the **Magic link**
tab on the login form — the link will arrive in Mailpit at
<http://localhost:8025>.

## What is included

The workspace contains the complete web app, worker, scheduler, database
schema/migrations/RLS, authentication and tenant permissions, Builder form
designer and runtime, compliance engine, Insights dashboards, printable report
studio, document and training editors, storage, notifications, and integration
sync/outbound automation. The old plugin system is retired; use
**Integrations**. Company-specific migration adapters belong in the ignored
private ETL package and are not part of the public repository.

[`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) is historical design context.
Verify any old phase/status note against current code before relying on it.
