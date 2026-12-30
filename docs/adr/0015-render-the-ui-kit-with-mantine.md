# Render the UI kit with Mantine

Status: accepted.

## Why

SafeOps should look and behave like its sibling projects Waycheck and iCTRL, which use Mantine. Rewriting every page would break the small-seam fork (ADR 0001): upstream changed 427 UI files in the 90 days to 2026-12-25, but made only 13 commits to `packages/ui`.

## Decision

- Mantine goes inside `@beaconhs/ui`. Component names, props and imports stay as they are, so pages do not change.
- Components move one group at a time: form fields, then selects, then display components, then tables.
- `Input` and `Textarea` stay native elements that use the Mantine theme's colours and radius. Mantine's `Input` adds a wrapper `<div>`, which dropped the `space-y-*` spacing in 462 places (136 files).
- `Button` renders Mantine's button with its two inner wrappers set to `display: contents`, and keeps the native `type="submit"` default.
- `SearchSelect` (and `Select` over it) uses Mantine's `Combobox` for the list, keyboard and desktop dropdown. The phone bottom sheet stays the kit's own, because Mantine has no equivalent with the on-screen keyboard handling.
- `Badge`, `Alert`, `EmptyState`, `Card` (as `Paper`) and `Skeleton` take Mantine's look: borderless tinted badges, flat alerts, unboxed empty states, bordered cards with no shadow, pulsing skeletons. Badges stay in sentence case and use SafeOps colours, not Mantine's uppercase and palette.
- `Table` and its parts take Mantine's look: sentence-case bold headers on the card background, a row hover, and no row entrance animation. Cells keep 12 px padding. The parts must sit inside `Table`. One exception to unchanged props: `TableRow` no longer takes `noAnimate` or motion props, which no page used. Record lists and reports use these parts. Data-entry grids (vehicle log, form filler, designer preview) and the Insights data and pivot tables use them with `bare`: no card, spacing or hover, so each grid keeps its own frame and cell padding. Print pages and email/PDF template HTML keep their own `<table>`.
- The Insights graphs are drawn with `@mantine/charts` (on `recharts`), which replaces ECharts. Pages still hand `viz-chart.client.tsx` the library-free `VizChartSpec`, and the data palette is unchanged. Two differences from ECharts: the gauge is an arc with the value and its range in the middle, with no needle or ticks, and a long legend scrolls instead of paging.
- `Drawer`, `Popover`, `SignaturePad`, `Sparkline`, `AnimatedNumber`, `RichTextEditor`, `FileUploader` and `PageHeader` keep their own code.
- Plain elements in pages stay as they are.
- If buttons and inputs need style fixes across many pages, stop and theme the existing kit instead.

## Wiring

- `apps/web/src/components/safeops-mantine-provider.tsx` holds the Mantine theme. The app's `ThemeProvider` owns light and dark; Mantine follows it.
- `apps/web/src/app/globals.css` orders the CSS layers `theme, base, mantine, components, utilities`, so Tailwind classes override Mantine.
- Do not import `@mantine/core/styles.css`, `styles.layer.css` or `baseline`: they restyle `<body>`. Add one `<Component>.layer.css` for each component the kit starts to use, and add the component to `apps/web/vitest.setup.ts`.
