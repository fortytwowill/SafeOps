# Clear the dependency advisories inherited from upstream with pins and overrides, and record the one that stays

Status: accepted.

## Why

The review gate's dependency scan (`static (deps)`) failed the Bun migration (ADR 0002). `bun audit` on `abe32fe4` plus SafeOps lists 52 advisories on versions upstream had pinned: 3 critical, 21 high, 25 moderate, 3 low. One critical advisory is exploitable in this product: `better-auth` before 1.7.7 lets an OAuth state value act as a magic link and sign in as another user (GHSA-965c-763c-88jm), and SafeOps signs people in by magic link.

After this change `bun audit` lists 1 advisory (moderate, `glob@7.2.3`, below).

## What changed

Direct dependencies (the version ranges in `package.json` files):

| Package       | From      | To                          | Fixes                                                                                              |
| ------------- | --------- | --------------------------- | -------------------------------------------------------------------------------------------------- |
| `better-auth` | `^1.6.23` | `^1.7.7` (resolves 1.7.31)  | critical magic-link / OAuth-state takeover, high OAuth Proxy and device-login, low drizzle-adapter |
| `vite`        | `8.1.6`   | `8.1.7`                     | critical dev-server remote code execution (dev and test only)                                      |
| `zod`         | `^4.4.3`  | `^4.6.6`                    | high memory exhaustion on oversized collections                                                    |
| `nodemailer`  | `^10.0.9` | `^10.1.4` (resolves 10.6.8) | three moderate address-parser bugs                                                                 |
| `mssql`       | `^11.0.1` | `^12.8.9`                   | pulls `tedious` 20 (high infinite loop) and `@azure/msal-node` 7 (high parameter disclosure)       |

Transitive dependencies (root `package.json` `overrides`, version-qualified so each one names the exact copy it replaces and stops applying once that copy goes away):

| Override                                                              | Fixes                                       | Reached through                                |
| --------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------- |
| `cross-spawn@7.0.6` to `7.1.1`                                        | critical and high Windows command injection | eslint, cross-env                              |
| `undici@6.28.1`, `@7.29.1`, `@8.10.2` to `6.29.1`, `7.30.1`, `8.12.2` | 21 high and moderate                        | jsdom, puppeteer tooling                       |
| `ws@8.21.0` to `8.23.4`                                               | high memory exhaustion                      | puppeteer-core, jsdom                          |
| `unzipper@0.10.14` to `0.12.5`                                        | high zip-slip write                         | exceljs                                        |
| `dompurify@3.4.17` to `3.5.1`                                         | high and moderate sanitizer bypass          | isomorphic-dompurify                           |
| `semver@6.3.1`, `@7.8.5` to `6.3.2`, `7.8.6`                          | moderate regex DoS                          | eslint, typescript-eslint                      |
| `terser@5.51.2` to `5.51.4`                                           | moderate source-map leak                    | webpack                                        |
| `glob@13.0.6` to `14.0.9`, `minimatch@10.2.5` to `11.0.19`            | moderate                                    | Sentry bundler plugin, typescript-estree       |
| `css-what@6.2.2` to `8.1.0`                                           | three moderate parser DoS                   | juice, cheerio                                 |
| `zod@4.4.3`, `zod@3.25.76` to `4.6.7`                                 | high                                        | knip, eslint-plugin-react-hooks, chromium-bidi |

No package is added to `trustedDependencies`, and `minimumReleaseAge` is unchanged. `dompurify` is pinned to 3.5.1 because 3.5.2 was published on the day of this change and the one-day rule blocks it.

## What stays

`glob@7.2.3`, moderate, "absolute `ignore` pattern bypassed when the path contains braces", reached through `exceljs@4.4.0` → `archiver@5` → `archiver-utils`. There is no fix in the 7.x line, glob 14 changed its API so the override would break `archiver-utils`, and `exceljs` has had no release since 2024-12. SafeOps does not call a glob function through it: `exceljs` writes zip entries with `append`, and `archiver` builds its own file lists with `readdir-glob`. The way out is replacing `exceljs`, which is a feature decision and not part of this change.

## Observed checks

- `bun install --frozen-lockfile`, `format:check`, `typecheck`, `lint`, `deadcode:check` and `build` exit 0.
- Tests: `auth` 21, `emails` 51, `email-render` 80, `db` 260 (with Postgres 19 up), `worker` 29 files all pass. Web is 351 of 356 files; `forms-pdf` has 5 failing tests. Both match the branch below: the PDF tests need Chrome and `browser-diagnostics` needs a `localStorage` Node 26 lacks.
- Magic-link sign-in on `better-auth@1.7.31`: request, mail arrives in Mailpit, the link returns 302 to `/dashboard` with a session for the seeded admin, and a second use of the same link redirects with `INVALID_TOKEN`.
- `exceljs` writes a workbook and reads it back from a buffer and from a stream with `unzipper@0.12.5`.
- `juice` still inlines `p.a > b:not(.x)` with `css-what@8.1.0`.
- `mssql` loads and a connection attempt to a closed port fails with `ESOCKET`. No SQL Server was available, so a real query was not run.
- `chromium-bidi` loads and parses with `zod@4.6.7` although it asks for zod 3. I expect it to be used only when Puppeteer runs in WebDriver BiDi mode (not confirmed); SafeOps uses the default CDP mode. The image workflow's `%PDF-` probe is the check that covers PDF printing.

## Consequences

- After deploying, people with a pending magic link must request a new one, and any sign-in through OAuth or SAML that was in progress must be restarted (better-auth's upgrade note). Run every server that shares the `verification` table on the new version together.
- better-auth 1.7 moved some options (`experimental.joins`, captcha endpoint paths, MCP plugin). SafeOps uses none of them. The 1.7.0 to 1.7.2 account-schema change was reverted in 1.7.3, so there is no migration.
- `tedious` 20 needs Node 22 or later and `mssql` 12 needs Node 18.19 or later. The image runs Node 24.
- An upstream sync that raises a pinned version past an override makes that override inert, and a sync that changes `overrides` or the version ranges above must be merged by hand (`docs/UPSTREAM-SYNC.md`, `package.json` rows).
- Run `bun audit` after each upstream sync.
