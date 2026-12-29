# Maintain SafeOps as a small-seam fork of BeaconHS

## Why

SafeOps needs BeaconHS's HSE behaviour, tenant isolation and audit trail, and must keep merging upstream fixes. A heavy rename or rewrite makes every upstream merge a conflict. So SafeOps changes upstream code in small seams and puts its own logic in new files or single choke points.

Rules:

1. Keep the `@beaconhs/*` package scope, the root package name `beaconhs`, database role names, environment variable names and upstream identifiers. The GitHub repository itself is named `SafeOps` ([ADR 0012](0012-rename-the-github-repository-to-safeops.md)).
2. Put SafeOps logic in new files (new packages, translation overlays, a CSS theme file) or in one choke point that many callers already pass through.
3. Never edit `packages/i18n/src/messages/{en,fr,es}.json`. Catalogue keys are hashes of the English text, so editing a catalogued literal breaks its key. SafeOps renders the product name through a seam and ships translations as overlays.
4. Licence stays AGPL-3.0-or-later; `NOTICE` and an in-app source page record the modification.
5. Upstream `deploy/` and `.github/workflows/deploy-dev.yml` are kept unused, and unmodified with one exception: the local `collabora` compose profile mounts `deploy/k8s/app/collabora-branding.js`, so its accent colours follow ADR 0007. The `deploy-dev` job in `ci.yml` only runs in the upstream repository.

SafeOps-owned files (rewritten or added; keep ours on merge conflicts): `NOTICE`, `AGENTS.md`, `CLAUDE.md`, `GLOSSARY.md`, `docs/planning/*`, `docs/archive/*`, `docs/adr/*`, `docs/UPSTREAM-SYNC.md`, `docs/POSTGRES-UPGRADE.md`, `docs/BACKEND.md`, `docs/FRONTEND.md`, `bun.lock`, `bunfig.toml`, `Dockerfile`, `docker/entrypoint.sh`, `.github/workflows/safeops-image.yml`, `packages/safeops-brand`, `packages/i18n/src/messages/safeops/*`, `apps/web/src/app/safeops-theme.css`, the brand logo component and icons.

## Consequences

- Upstream merges stay mechanical: see `docs/UPSTREAM-SYNC.md`.
- Guard tests list every new upstream string, colour or formatter that needs SafeOps treatment after a merge.
- Some SafeOps code lives in places named `beaconhs`; this is intentional.
