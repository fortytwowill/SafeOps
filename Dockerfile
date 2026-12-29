# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
# Multi-stage build for beaconhs Next.js app + worker.
# Single image, role-specific entrypoints selected by $APP_ROLE
# (web | worker | scheduler | storage-init).

# Bun is the package manager and the web/worker runtime (see docs/adr/0002).
# Node 24 stays in the image for the build-time Chrome download and as the
# documented fallback runtime.
ARG NODE_VERSION=24.24.0
ARG NODE_IMAGE_DIGEST=sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG BUN_VERSION=1.5.0
ARG BUN_IMAGE_DIGEST=sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d
FROM oven/bun:${BUN_VERSION}-slim@${BUN_IMAGE_DIGEST} AS bun

FROM node:${NODE_VERSION}-bookworm-slim@${NODE_IMAGE_DIGEST} AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
# Fail the build when this Bun's ICU data lacks the America/Edmonton rules
# (06 is the correct local hour at 2027-01-15T12:00Z).
RUN bun -e 'const h=new Intl.DateTimeFormat("en-US",{timeZone:"America/Edmonton",hour12:false,hour:"2-digit"}).format(new Date("2027-01-15T12:00:00Z")); if(h!=="06"){console.error("time zone data check failed: "+h);process.exit(1)}'
WORKDIR /app

# --- Builder ---
# Self-contained: install in place so the hoisted node_modules and workspace
# links exist. .dockerignore keeps node_modules/.next out of the context.
FROM base AS builder
ARG NEXT_PUBLIC_SENTRY_DSN
ARG DEPLOYMENT_VERSION
ENV NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN}
ENV DEPLOYMENT_VERSION=${DEPLOYMENT_VERSION}
# Next uses this release identifier to detect stale browser clients during a
# rolling deployment. Production image builds must receive the exact Git SHA.
RUN printf '%s' "$DEPLOYMENT_VERSION" | grep -Eq '^[0-9a-f]{40}$'
# The production type-analysis graph now exceeds V8's container default heap
# on clean BuildKit workers. Keep the larger ceiling in the builder only; the
# runtime image retains Node's normal memory policy.
ENV NODE_OPTIONS=--max-old-space-size=4096
COPY . .
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile
# A stable Server Action key lets an action rendered immediately before a
# rollout be decrypted by the replacement instance. BuildKit mounts the key
# only for this command; it is not persisted as an image environment variable.
RUN --mount=type=secret,id=next_server_actions_key,required=true \
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$(cat /run/secrets/next_server_actions_key)" \
    bun run build --filter=@beaconhs/web

# --- Worker runtime ---
# The worker runs from TypeScript source under Bun, so it needs only its
# production dependencies and the workspace packages it imports.
FROM base AS worker-runtime
WORKDIR /worker
COPY package.json bun.lock bunfig.toml tsconfig.base.json ./
COPY patches ./patches
COPY apps/web/package.json ./apps/web/package.json
COPY apps/worker ./apps/worker
COPY packages ./packages
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production --filter '@beaconhs/worker'

# --- Runtime ---
FROM base AS runner
ARG TARGETARCH
# Chrome for Testing publishes its Linux headless shell for these two CPU types only.
RUN case "$TARGETARCH" in amd64|arm64) ;; *) echo "SafeOps runtime requires linux/amd64 or linux/arm64" >&2; exit 1 ;; esac
ENV NODE_ENV=production

# Headless-browser shared libs for PDF rendering (worker), plus LibreOffice
# (Impress for the slides import, Writer for document version renders) +
# poppler (pdftoppm page images, pdfunite book concatenation).
RUN apt-get update && apt-get install -y --no-install-recommends \
    fonts-liberation libnss3 libatk-bridge2.0-0 libcups2 \
    libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 \
    libxrandr2 libgbm1 libasound2 ca-certificates curl unzip \
    libreoffice-impress libreoffice-writer poppler-utils \
    && rm -rf /var/lib/apt/lists/*
# PDF rendering uses a PINNED chrome-headless-shell (Chrome for Testing), not
# the distro chromium package: Debian's chromium floats with security updates
# and its 150.x build crashes (SIGTRAP) on headless launch in containers, which
# silently broke every PDF render. The pinned shell build is version-locked,
# print-oriented (no dbus/profile/signin subsystems), and puppeteer-tested.
ARG HEADLESS_SHELL_VERSION=159.0.8154.112
# Keep at 3.3.3 or newer: 3.0.6 downloaded the x86-64 build on arm64.
RUN npx --yes @puppeteer/browsers@3.3.3 install chrome-headless-shell@${HEADLESS_SHELL_VERSION} --path /opt/chrome \
    && shell_path="$(find /opt/chrome/chrome-headless-shell -type f -name chrome-headless-shell -perm -111 -print -quit)" \
    && test -n "$shell_path" \
    && ln -s "$shell_path" /usr/local/bin/chrome-headless-shell
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/local/bin/chrome-headless-shell

COPY --chown=node:node --from=builder /app/apps/web/.next/standalone ./
COPY --chown=node:node --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --chown=node:node --from=builder /app/apps/web/public ./apps/web/public
COPY --chown=node:node --from=worker-runtime /worker /worker
COPY --chown=node:node docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p /opt/beaconhs-tenant-plugins

ENV APP_ROLE=web
ENV HOME=/home/node
EXPOSE 3000
USER node
ENTRYPOINT ["/entrypoint.sh"]
