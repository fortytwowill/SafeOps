# SafeOps translation overlays

`en.json`, `fr.json` and `es.json` here are merged over the upstream catalogues (`../en.json`, `../fr.json`, `../es.json`, which stay untouched) by `getAppMessages` in `../../messages.ts`. The overlay wins on a clash. Add a key to all three files in the same commit.

- `fr.json` is French (Canada, `fr-CA`); `es.json` is Spanish (Latin America, `es-419`).
- `same-as-english.json` lists, per language, English values that stay English on purpose (names, acronyms, units, cognates).
- `terminology.json` lists terms that must not appear (checked by `apps/web/src/i18n/safeops-coverage.test.ts`).
- The glossary is `/GLOSSARY.md`.

## Provenance (read this before you trust the text)

The translations are machine-assisted and **not yet reviewed by a native speaker**.

1. The upstream catalogue's French and Spanish were the starting draft.
2. A language model translated every referenced key (the client message manifest, the keys the worker uses, and the user-guide articles) into fr-CA and es-419 against the glossary.
3. A second, independent model pass reviewed each batch against the English meaning and the glossary and corrected it.
4. Automated checks (`safeops-coverage.test.ts`, `safeops-copy-audit.test.ts`) enforce coverage, placeholders, formatting and forbidden terms. They cannot judge wording.

Have a native reader go through at least the sign-in, dashboard, incident, inspection and form-fill screens before customers rely on this text.
