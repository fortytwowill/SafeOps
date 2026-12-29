# Build the image for arm64 as well as amd64

Status: accepted.

## Why

The image built for `linux/amd64` only, and the `Dockerfile` stopped any other build. The cause was one tool. `@puppeteer/browsers` 3.0.6, which downloads the pinned Chrome that prints PDFs, fetched the x86-64 Chrome on an arm64 machine, so every PDF failed there. Version 3.3.3, which `bun.lock` and CI already use, fetches the arm64 Chrome. Nothing else in the image is tied to one CPU type: the Bun and Node base images, the native packages in `bun.lock`, the service images in `docker-compose.yml` and the seccomp profile all cover arm64. An arm64 image runs on Apple Silicon and on arm64 servers without emulation.

## Decision

- The `Dockerfile` installs the pinned Chrome with `@puppeteer/browsers` 3.3.3 and accepts `linux/amd64` and `linux/arm64`. It still stops any other CPU type, because Chrome for Testing publishes its Linux headless shell for these two only.
- `.github/workflows/safeops-image.yml` builds and tests the image twice: as `image` on an amd64 runner and as `image-arm64` on an arm64 runner. Both run the same steps, the two PDF checks included.
- The Chrome version, the base image digests and the seccomp profile are unchanged.

## Consequences

- Each pull request to `main` runs two image jobs. An arm64 break shows on the pull request that causes it.
- A new Chrome pin must be a version that Chrome for Testing publishes for `linux-arm64`. It does so from 153.0.8001.0 on.
- `deploy-dev.yml` and `deploy/dokploy-dev.compose.yaml` are upstream's and still name `linux/amd64`. They do not run on this fork.
