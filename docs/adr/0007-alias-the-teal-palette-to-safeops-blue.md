# Alias the teal palette to SafeOps blue

## Why

Upstream colours its brand with Tailwind `teal-*` utilities (about 1,800 uses), AppKit's `--ch-primary` tokens, `packages/ui` primary variables and a few dozen hard-coded hexes. SafeOps is blue (`#1971c2` primary). Rewriting 1,800 class names makes every upstream merge conflict (ADR 0001).

## Decision

- `apps/web/src/app/safeops-theme.css` redefines `--color-teal-50…950` as the Mantine blue scale, so `teal-*` utilities render blue. It also overrides AppKit's `--ch-primary*` and `--ch-ring` for light and dark, and defines `.safeops-gradient-text`.
- `packages/ui/src/styles.css` primary is `25 113 194` (dark `77 171 247`).
- Hard-coded brand hexes are replaced by a fixed map (`#0f766e`→`#1971c2`, `#0d9488`→`#1c7ed6`, …). The data-chart palette, the swatch list, one error-message example and two schema comments keep their teal values on purpose.
- `brand-color-guard.test.ts` fails if an old brand hex reappears outside those files.
- Fonts are Allo (the `allo-font` package) and JetBrains Mono (`next/font/google`).
- One `ThemeProvider` now sits in the root layout, so signed-out pages, the toaster, Excalidraw and the Insights graphs all follow the theme. Public pages get a small preferences button (`PublicPreferences`). `global-error.tsx` no longer uses next-intl (there is no provider when it renders) and carries its own en/fr/es copy and a dark variant.

## Consequences

- A class named `teal-700` renders blue. Say so in a comment when you write new code.
- Contrast on the blue scale: white on 700 is 5.02:1, white on 800 is 6.09:1.
- Upstream merges stay clean for the aliased files; the replaced hexes can still conflict, and the guard test names the files to redo.
