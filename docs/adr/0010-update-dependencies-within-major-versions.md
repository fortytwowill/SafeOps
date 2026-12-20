# Update dependencies to the latest release within each major version, and hold the rest

Status: accepted.

## Why

`bun outdated --recursive` on `main` listed 78 packages behind their latest release: 13 patch, 38 minor and 27 major. Minor and patch releases are the safe bulk of it; major releases need code changes and their own review.

## What changed

47 of the 51 packages behind by a minor or patch release now use the latest release (ranges in `package.json` raised, `bun.lock` regenerated). This includes `next-intl`, the AWS SDK clients, the Tiptap packages, `@napi-rs/canvas`, `@tailwindcss/postcss`, `turbo` and `prettier-plugin-tailwindcss`. Two files needed a formatting pass because the new Prettier formats them differently.

## Held back on purpose

The other 4 would have been bumped by a plain update and broke or orphaned something, so they stay where they were:

- `next` and `eslint-config-next` stay at 16.4.6. `patches/next@16.4.6.patch` is applied to it, and `apps/web/src/lib/compression-stream.test.ts` (listener count on a backpressured gzip stream) fails on 16.5.3. Move the patch to the new version before raising Next.
- `@braedonsaunders/appkit-pdf` is pinned to exactly `0.7.0` (it was `^0.7.0`). A caret range resolves 0.7.1, and `patches/@braedonsaunders__appkit-pdf@0.7.0.patch` no longer applies to it ("no longer applies" warning from `bun install`).
- `grapesjs` stays at `^0.22.16`. 0.23 is a breaking release for a 0.x package, and `@grapesjs/react@2.0.0` depends on `^0.22.5`, so the template editors failed to typecheck.

## Not updated: 27 major releases

`@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/openai`, `@ai-sdk/openai-compatible`, `ai`, `@braedonsaunders/appkit-reports` (patched at 2.0.1), `@sentry/nextjs`, `@sentry/node`, `@types/node` (24 matches the Node 24 LTS the project runs), `@xyflow/react`, `bullmq` (queue backend is undecided, ADR 0004), `codemirror` (5 to 6 is a rewrite), `cron-parser`, `dotenv`, `eslint`, `framer-motion`, `ioredis`, `isomorphic-dompurify`, `jsdom`, `pdfjs-dist`, `postgres`, `puppeteer-core`, `react-grid-layout`, `typescript`, `unpdf`, `vitest` and `web-push`.

None of these was tried. Each needs its own branch, its own migration notes and the full gate set.

## Consequences

- An upstream sync that touches a pinned or patched package above must be merged by hand.
- `bun outdated --recursive` will keep listing the held packages. That is expected.
