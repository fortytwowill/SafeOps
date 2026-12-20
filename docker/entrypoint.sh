#!/usr/bin/env sh
set -e

case "${APP_ROLE:-web}" in
  web)
    exec bun apps/web/server.js
    ;;
  worker)
    cd /worker && exec bun apps/worker/src/index.ts
    ;;
  scheduler)
    cd /worker && exec bun apps/worker/src/scheduler.ts
    ;;
  storage-init)
    cd /worker && exec bun apps/worker/src/storage-init.ts
    ;;
  *)
    echo "Unknown APP_ROLE: ${APP_ROLE}" >&2
    exit 1
    ;;
esac
