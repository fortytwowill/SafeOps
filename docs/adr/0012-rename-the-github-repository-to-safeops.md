# Rename the GitHub repository to SafeOps

Status: accepted.

## Why

The product is SafeOps, but its repository was still `fortytwowill/beaconhs`, and an older private project held the name `fortytwowill/SafeOps`. The repository name is the first thing a visitor reads, and it is part of every source link the licence makes us publish. ADR 0001 rule 1 kept the name `beaconhs` to keep upstream merges mechanical, but the GitHub repository name takes no part in a merge.

## Decision

- The old private project is renamed `fortytwowill/SafeOps-legacy`. The fork is renamed `fortytwowill/SafeOps` and stays in the fork network of `braedonsaunders/beaconhs`.
- `SOURCE_URL` in `packages/safeops-brand/src/index.ts`, `NOTICE`, the README and the docs point to the new address. `UPSTREAM_SOURCE_URL` and every BeaconHS copyright line are unchanged.
- Nothing inside the code is renamed. The `@beaconhs/*` scope, the root package name `beaconhs`, database roles, environment variable names and upstream identifiers stay, as ADR 0001 says.
- Issues and private vulnerability reporting are switched on; the README points readers to both.

## Consequences

- GitHub redirects the old `fortytwowill/beaconhs` web and git addresses for as long as nobody reuses that name.
- The address `fortytwowill/SafeOps` now opens this public repository. A clone of the old private project must run `git remote set-url origin https://github.com/fortytwowill/SafeOps-legacy.git`.
- `gh` still treats upstream as the default repository of a fork, so every `gh pr` command passes `--repo fortytwowill/SafeOps`.
