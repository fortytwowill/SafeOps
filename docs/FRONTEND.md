# Frontend how-to

Read [AGENTS.md](../AGENTS.md) first. It holds the engineering rules. This file
records the current UI wiring so you can make a change without inventing a
second convention. Colours, sizes and states are in
[the design brief](planning/DESIGN-BRIEF.md); screens are in
[the flow document](planning/FLOW.md). Paths are from the repository root.

## `@beaconhs/ui`

`packages/ui/src/index.ts` exports the shared kit: `Button`, `Input`,
`Textarea`, `Select`, `SearchSelect`, `Card`, `Label`, `Badge`, `Alert`,
`EmptyState`, `Table`, `Skeleton`, `Separator`, `PageHeader`, `Drawer`,
`Popover`, `FileUploader`, `SignaturePad`, `AnimatedNumber`, `Sparkline`,
`TabContent`, plus `cn` and the link/text context helpers from `utils.ts`,
`link-context.tsx` and `text-context.tsx`. Both `apps/web` and the package are
listed in `transpilePackages` in `apps/web/next.config.ts`.

Shared design tokens are CSS variables in `packages/ui/src/styles.css`:
`--color-bg`, `--color-fg`, `--color-muted`, `--color-border`, `--color-primary`,
`--color-primary-fg`, `--color-danger`, `--color-warning`, `--color-success`
and `--radius`, with a `.dark` override block. `apps/web/src/app/globals.css`
imports it. Use the existing component before adding a local lookalike.

## Mantine

The kit is moving to Mantine components inside the same exports and props
(ADR 0015). Pages keep importing from `@beaconhs/ui`. Theme and provider are in
`apps/web/src/components/safeops-mantine-provider.tsx`; component stylesheets are
imported in `apps/web/src/app/globals.css`. A new component also goes in the
provider mock in `apps/web/vitest.setup.ts`.

## Tailwind

The app uses Tailwind 4 through `@import 'tailwindcss'` and
`@config '../../tailwind.config.ts'` in `apps/web/src/app/globals.css`.
`apps/web/tailwind.config.ts` scans `src`, the UI package and the analytics
viz folder; it extends `fontFamily.sans` and loads the `forms` and `typography`
plugins. Dark mode is a custom variant:
`@custom-variant dark (&:where(.dark, .dark *))`, so `dark:` depends on the
`.dark` class on `<html>`, not the OS setting. Bare `border` utilities get a
v4 compatibility default of gray-200 in `globals.css`.

Keep both light and dark states when changing UI. Tokens from
`packages/ui/src/styles.css` are available through Tailwind's theme variables.
The operational tables use dense, calm, scannable styling; do not switch to a
different icon set or component library.

## Icons

Use `lucide-react` only. It is the icon dependency in `apps/web/package.json`,
`packages/ui/package.json` and `packages/reports/package.json`; no other icon
package is installed. `ThemeToggle`, for example, uses `Sun`, `Moon` and
`Monitor` from `lucide-react`.

## Theme mechanism

There are three choices: `light`, `dark` and `system`. The inline `THEME_INIT`
script in `apps/web/src/app/layout.tsx` runs before paint, reads
`localStorage.getItem('theme')`, resolves `system` against
`prefers-color-scheme`, and puts an explicit `.light` or `.dark` class on
`<html>` to avoid a white flash.

`ThemeProvider` is mounted once in `apps/web/src/app/layout.tsx`, so signed-out pages follow the theme too (they get `PublicPreferences`, a settings button, on login, invite, verify and `/source`). The provider
itself is `apps/web/src/components/theme-provider.tsx`: it exposes
`theme`, `resolvedTheme`, `setTheme` and `mounted` through `useTheme()`,
persists the choice under the `theme` key, follows OS changes in `system`
mode, and re-applies both classes on change. `ThemeToggle` in
`apps/web/src/components/theme-toggle.tsx` is a three-way segmented control,
or a single cycling button when `collapsed`; `AccountMenu` renders it in
`apps/web/src/components/account-menu.tsx`. UI that needs the resolved mode
calls `useTheme()` and uses `resolvedTheme`; the provider must be above it.

## i18n and how a string reaches the screen

Stored locales are `en`, `fr` and `es`. `SUPPORTED_LOCALES`, `AppLocale`,
`LOCALE_OPTIONS` and the locale negotiation helpers are in
`packages/i18n/src/index.ts`. `apps/web/src/i18n/request.ts` resolves the
request locale from the request context first, then
`localeFromAcceptLanguage()`, and hands the catalogue and the user's timezone
to next-intl. `apps/web/src/i18n/messages.ts` returns
`getAppMessages(locale)` from `@beaconhs/i18n/messages`.

The catalogue has fixed namespaces such as `Shell`, `Nav` and `Forms`, plus a
large `Generated` namespace keyed by a hash of the English source text.
`systemMessageKey()` in `packages/i18n/src/system-key.ts` derives that key;
`@beaconhs/i18n/key` exposes the same function. `translateSystemCopy()` in
`packages/i18n/src/messages.ts` hashes the source, looks it up in `Generated`
and substitutes `{value0}` tokens; unknown source text passes through as
English. `createSystemTranslator(locale)` wraps it for later calls.

Ways to render a string:

- `useTranslations('Shell')` from `next-intl` is for the normal named
  namespaces. `ThemeToggle` reads `theme`, `light`, `dark` and `system` this
  way.
- `GeneratedText` from `apps/web/src/i18n/generated.tsx` takes a `Generated`
  key id and optional values, for example on `apps/web/src/app/login/page.tsx`.
- `GeneratedValue` from the same file wraps a registry or config value that is
  known system copy. It hashes a string at render time, translates it when the
  key exists and otherwise renders the original value; `ThemeProvider` uses it
  for its children.
- `useGeneratedValueTranslations()` returns the function often named
  `tGeneratedValue` in components. It translates string values such as error
  messages while leaving non-strings alone. See
  `apps/web/src/app/login/login-form.tsx`.
- On the server, `getGeneratedTranslations()`, `getGeneratedValueTranslations()`
  and `getGeneratedRawValueTranslations()` live in
  `apps/web/src/i18n/generated.server.ts`. The last one avoids ICU parsing for
  Markdown.
- Stored enum values (`pending_review`, `no_injury`) go through `EnumLabel` or
  `useEnumLabel()` from `generated.tsx`, `getEnumLabels()` on the server, and
  `systemEnumLabel(locale, value)` for emails. Labels live in the `StatusLabels`
  namespace of the three `safeops` overlays, keyed by the raw value, so a status
  `open` never gets the translation of the "Open" button. Add new enum values
  there. Do not render `value.replace(/_/g, ' ')`.

Only keys listed in `apps/web/src/i18n/client-message-keys.ts` are serialized
to the browser; `getClientMessages()` in `apps/web/src/i18n/client-messages.ts`
filters the full catalogue with that list. Long guide bodies stay server-side.

### Adding a string today

Compute the key from the exact English text, add that key to `Generated` in
`en.json`, `fr.json` and `es.json` under `packages/i18n/src/messages/safeops/`, then use
`GeneratedText` with the id or leave the English literal in place and wrap it
with `GeneratedValue`. Do not rename a catalogued English literal: that changes
its key. After adding client-side copy, regenerate the manifest with
`bun run --filter @beaconhs/web i18n:client-messages` (it runs
`apps/web/scripts/generate-client-messages.ts` and rewrites
`apps/web/src/i18n/client-message-keys.ts`).

The key command, run from the repository root:

```bash
bun -e "import {systemMessageKey} from './packages/i18n/src/system-key.ts'; console.log(systemMessageKey(process.argv[1]))" "Text"
# m_1ca9a0811729da
```

## Formatting rule

`apps/web/src/lib/datetime.ts` owns server-side date formatting.
`formatDateTime(d, timeZone, locale)` and `formatDate(d, timeZone, locale)` call
`new Intl.DateTimeFormat(locale, { timeZone, dateStyle, timeStyle })` with an
`AppLocale` code and the viewer's IANA timezone from `ctx.timezone`. A bare
`toLocaleString()` on the server uses UTC and shows the wrong hour, so pass both
values explicitly. `wallClockParts()` uses a fixed `en-US` formatter only to
round-trip `<input type="datetime-local">` values; `datetimeLocalValue()` and
`parseDatetimeLocal()` are the helpers for that job.

SafeOps formats with a BCP 47 tag, not the stored code. `INTL_LOCALE` in `@beaconhs/i18n` maps
`en` → `en-CA`, `fr` → `fr-CA`, `es` → `es-419`; stored codes and the database do not change. Every
user-visible `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString` and `new Intl.*` takes a
variable named `intlTag` as its first argument: `useIntlLocale()` (`apps/web/src/i18n/use-intl-locale.ts`)
in client code, `INTL_LOCALE[ctx.locale]` on the server, `INTL_LOCALE[ctx.defaultLocale]` for one
message to many people. `safeops-format-guard.test.ts` fails on a missing tag, `undefined`, `[]`, a
string literal or a bare `locale`; stable machine formats (ISO day keys, zone arithmetic) are listed
by file in that test.

## User guide and walkthrough duty

AGENTS.md rule 7 is mandatory: every user-facing change updates its manual
article in the same commit. Articles are code under
`apps/web/src/lib/manual/content/*` (`_shared.ts`, `frontline.ts`,
`getting-started.ts`, `knowledge-assets.ts`, `oversight-admin.ts`), typed by
`apps/web/src/lib/manual/types.ts` and assembled by
`apps/web/src/lib/manual/registry.ts`. The registry also supplies
`searchManualArticles()` to the assistant's guide search tools, so stale text
becomes wrong assistant advice.

Report a bug is the footer link (lg and up) and the last row of the Menu drawer
(below lg). Both mount in `app-shell.tsx`: `BugReportFooter` in the shell body and
`BugReportMenuItem` through the `footer` slot of `mobile-nav-toggle.tsx`. Clicking
either dispatches the `safeops:report-bug` window event, which the footer listens
for; the dialog lives in the footer so it survives the drawer closing. The shell
receives `canReportBug` from `(app)/layout.tsx`, which resolves `bugReportDestination()`.

Guided tours live in `apps/web/src/lib/walkthroughs/registry.ts`. Steps target
`data-walkthrough="…"` attributes and stable `a[href="…"]` selectors; keep
those selectors when refactoring the surrounding components. Per-tenant tour
settings live in `walkthrough_settings`.

## List pages

Every table or record list ships with search, relevant filters and pagination,
driven by the URL. The shared primitives are `parseListParams()` in
`apps/web/src/lib/list-params.ts`, `SearchInput` in
`apps/web/src/components/search-input.tsx`, `FilterChips` in
`apps/web/src/components/filter-bar.tsx`, `SortableTh` in
`apps/web/src/components/sortable-th.tsx` and `Pagination` in
`apps/web/src/components/pagination.tsx`. Page shells
(`PageContainer`, `ListPageLayout`, `DetailPageLayout`, `WizardLayout`) are in
`apps/web/src/components/page-layout.tsx`. Never render an unbounded or
unsearchable table.

## The brand seam

The product name comes from one place: `@beaconhs/safeops-brand`
(`packages/safeops-brand/src/index.ts`). `PRODUCT_NAME` is `SafeOps`; `brandCopy(text)` replaces every
`BeaconHS` in a string. See [ADR 0006](adr/0006-render-the-product-name-through-one-brand-seam.md).

- Catalogued copy: leave the English literal as it is. Its catalogue key is a hash of the text, so
  renaming it breaks the lookup. `getAppMessages(locale)` passes every catalogue string through
  `brandCopy`, so the user sees `SafeOps`.
- Uncatalogued system text (emails, prompts, API titles, file names): use `PRODUCT_NAME`.
- A string that must keep the upstream name (for example the source page) gets it as a value:
  `t('modified', { upstream: UPSTREAM_PRODUCT_NAME })`. Values are not rewritten.
- User-guide articles go through `localizeArticle` in `apps/web/src/lib/manual/registry.ts`.
- `apps/web/src/lib/brand-guard.test.ts` fails when a string names the upstream product and is
  neither catalogued nor on its allowlist.

## SafeOps strings and overlays

New SafeOps copy lives in `packages/i18n/src/messages/safeops/{en,fr,es}.json`, merged over the
upstream catalogue (overlay wins). Add the key to all three files in the same commit. Never edit
`packages/i18n/src/messages/{en,fr,es}.json`. The `/source` page and the "Source code and licence"
menu item use the `Source` and `Shell` overlay namespaces.

## Logo and icons

`apps/web/src/components/brand-logo.tsx` draws the mark (a white shield outline wearing an orange
hard hat on a navy tile) and the "SafeOps" wordmark (Allo, blue-to-orange gradient). The mark's
paths live in `apps/web/src/components/brand-mark.ts`, traced from
`.github/assets/safeops-mark-source.webp` (generation prompt:
`.github/assets/safeops-mark-source.prompt.txt`). `animated` and `draw` fade in once and do
nothing under `prefers-reduced-motion`. Run `bun apps/web/scripts/generate-brand-icons.mjs` to
regenerate the PNG and SVG icons, the outlined README logo (`.github/assets/safeops-logo*.svg`)
and the banner (`.github/assets/safeops-banner.png`). The README shows the banner under the logo,
and the same file is the GitHub social preview: after it changes, upload it by hand in the
repository settings under Social preview. A headless browser (`Bun.WebView`) draws the banner:
the photo `.github/assets/safeops-banner-scene.webp` under code-drawn text set in Allo, read from
the `allo-font` package. When not on macOS the script needs an installed Chrome; it stops with an
error when Allo does not load. The photo's exact generation prompt is
`.github/assets/safeops-banner-scene.prompt.txt`.

## Palette, fonts and dark mode

`teal-*` utilities render the SafeOps blue scale: `apps/web/src/app/safeops-theme.css` aliases the
scale and overrides AppKit's `--ch-primary*` tokens (ADR 0007). Primary is `#1971c2` (dark
`#4dabf7`). Do not add a second brand colour; use `teal-*` for the accent. Fonts are Allo
(`font-sans`, from the `allo-font` package) and JetBrains Mono (`font-mono`, from
`next/font/google`). `brand-color-guard.test.ts`
blocks the old teal hexes. Dark mode reaches Sonner (`ThemedToaster`) and Excalidraw through
`useTheme().resolvedTheme`, and the Insights graphs through the Mantine colour scheme. `global-error.tsx` has no providers, so it keeps its own copy and styles.

## Public language and missing keys

A signed-out visitor picks a language in the preferences button (`PublicPreferences`); that calls
`setPublicLocale` and stores the `safeops-locale` cookie. `apps/web/src/i18n/request.ts` resolves the
locale as signed-in session, then that cookie, then `Accept-Language`. A missing message key throws
outside production and is logged with `console.error` in production; the visible fallback is the
English catalogue value.
