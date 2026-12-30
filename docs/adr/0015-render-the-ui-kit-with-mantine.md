# Render the UI kit with Mantine

Status: accepted.

## Why

SafeOps should look and behave like its sibling projects Waycheck and iCTRL, which use Mantine. Rewriting every page would break the small-seam fork (ADR 0001): upstream changed 427 UI files in the 90 days to 2026-12-25, but made only 13 commits to `packages/ui`.

## Decision

- Mantine goes inside `@beaconhs/ui`. Component names, props and imports stay as they are, so pages do not change.
- Components move one group at a time: form fields, then display components, then tables, then selects.
- `Drawer`, `Popover`, `SignaturePad`, `Sparkline`, `AnimatedNumber`, `RichTextEditor`, `FileUploader` and `PageHeader` keep their own code.
- Plain elements in pages stay as they are.
- If buttons and inputs need style fixes across many pages, stop and theme the existing kit instead.

## Wiring

- `apps/web/src/components/safeops-mantine-provider.tsx` holds the Mantine theme. The app's `ThemeProvider` owns light and dark; Mantine follows it.
- `apps/web/src/app/globals.css` orders the CSS layers `theme, base, mantine, components, utilities`, so Tailwind classes override Mantine.
- Do not import `@mantine/core/styles.css`, `styles.layer.css` or `baseline`: they restyle `<body>`. Add one `<Component>.layer.css` for each component the kit starts to use.
