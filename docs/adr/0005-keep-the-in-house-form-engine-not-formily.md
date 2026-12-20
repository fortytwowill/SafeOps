# Keep the in-house form engine; do not adopt Formily

## Why

SafeOps considered replacing the Builder's form engine (`packages/forms-core`, `FormSchemaV1`, the designer and the filler in the web app) with Formily. Formily does not fit this codebase today.

Evidence (from the planning research of 2026-12-19; re-check before relying on it):

- The last release is 2.3.7, published 2025-05-15.
- The latest commit reverted a React 19 fix.
- Open issues #4254 and #4361 break forms under React 19 with StrictMode. SafeOps runs React 19.2 with StrictMode.
- There is no Tailwind adapter; its UI adapters target Ant Design, Element and similar kits.
- Validator locales are English, Chinese and Japanese only. SafeOps needs English, French and Spanish.
- The visual designer (Designable) was last published in 2022.

Replacing the engine would also mean migrating every saved `FormSchemaV1` document, the scoring, formula and automation primitives, and the PDF renderers, for no gain.

## Decision

Do not adopt Formily. Keep the Builder, `FormSchemaV1` and `packages/forms-core`.

## Consequences

- Form validation messages move to the translation catalogue (branch `safeops/i18n-server-text`), not to a third-party locale pack.
- Known accessibility gap, recorded here until fixed: the form renderer does not set `htmlFor` on labels, nor `aria-invalid` and `aria-describedby` on fields with errors.
- Revisit only if Formily publishes a release that fixes the React 19 StrictMode issues and gains a headless (UI-kit-free) renderer.
