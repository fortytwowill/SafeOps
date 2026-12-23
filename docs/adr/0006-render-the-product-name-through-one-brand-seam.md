# Render the product name through one brand seam

## Why

SafeOps shows the name "SafeOps", but upstream copy says "BeaconHS" in 1,084 places in 130 files. 55 of those are catalogued literals (their catalogue key is a hash of the English text) and 53 are uncatalogued literals or templates. Editing a catalogued literal changes its hash and breaks its lookup; editing upstream files everywhere makes every upstream merge a conflict (ADR 0001).

## Decision

- New package `@beaconhs/safeops-brand` exports `PRODUCT_NAME`, `UPSTREAM_PRODUCT_NAME`, the source and upstream URLs, `LICENSE_SPDX`, `MODIFIED_SINCE` and `brandCopy`.
- `getAppMessages` merges the SafeOps overlay over the upstream catalogue and passes every string through `brandCopy`. Catalogued literals stay as upstream wrote them.
- `translateSystemCopy` falls back to `brandCopy(source)`.
- `localizeArticle` (`apps/web/src/lib/manual/registry.ts`) applies `brandCopy` to every user-guide article in every locale, so the help pages, search, the AI assistant and the feedback engine all see the new name.
- Uncatalogued system text uses `PRODUCT_NAME` directly. Two catalogued literals sent straight to a model (`apps/web/src/lib/assistant/tools.ts`) are wrapped in `brandCopy` so their key stays valid.
- Kept as upstream wrote them: `BeaconHS_Relayout` (stored identifier), `X-BeaconHS-Export-Row-Limit` (header contract), option value `beaconhs`, comments, `packages/db/src/migrate.ts`, `migration-state.ts`, `packages/storage/src/index.ts`, `deploy/`, `scripts/`.
- `apps/web/src/lib/brand-guard.test.ts` parses every non-test source file and fails on a string that names the upstream product and is neither catalogued nor allowlisted. It also asserts that no merged catalogue string contains the upstream name.
- A public page `/source` and an account-menu item satisfy AGPL-3.0 section 13: it names the modified version, shows the licence, and links to the source at the running commit, `LICENSE`, `NOTICE` and the upstream project.
- The mark is a white shield outline wearing an orange hard hat on a navy tile (chosen by the owner). It replaced the shield-and-check mark. Its paths live in `apps/web/src/components/brand-mark.ts`, traced from `.github/assets/safeops-mark-source.webp` (generation prompt: `.github/assets/safeops-mark-source.prompt.txt`). The old lighthouse artwork, keyframes and icon generator are replaced.

## Consequences

- An upstream merge that adds a string naming "BeaconHS" fails the guard test and lists the string. If the string is catalogued upstream, the guard passes and the seam renders it; otherwise use `PRODUCT_NAME`.
- A string that must show the upstream name passes it as a value (`{upstream}`); values are not rewritten.
- The old test that the catalogue entry for the brand name equals `BeaconHS` still holds for the raw upstream file; the merged catalogue returns `SafeOps`.
