# Ship SafeOps translations as overlays, format with BCP 47 tags

## Why

SafeOps needs Canadian French and Latin American Spanish. The upstream catalogues (`messages/{en,fr,es}.json`) are generated and would conflict on every upstream merge (ADR 0001). The stored locale codes `en`, `fr`, `es` are in the database and in every tenant, and `Intl` given a bare `fr` or no tag at all formats for the wrong region or the server's language.

## Decision

- SafeOps strings live in `packages/i18n/src/messages/safeops/{en,fr,es}.json`. `getAppMessages` merges them over upstream (ADR 0006); a key goes into all three files in the same commit.
- `INTL_LOCALE` maps the stored codes to `en-CA`, `fr-CA`, `es-419`. It is the tag for `Intl` and for `<html lang>`. No database change.
- The variable holding that tag is named `intlTag`. A guard test fails on a locale-less or wrong-tag call; machine-format sites are listed by file in the test.
- A signed-out visitor chooses a language in the preferences button; the choice is the `safeops-locale` cookie. Session locale wins over it, then `Accept-Language`.
- A missing message key throws outside production and is logged in production, so it cannot pass unseen. The fallback value is the English catalogue entry.
- `LOCALE_OPTIONS` labels read "French (Canada)" and "Spanish (Latin America)".

## Consequences

- English is Canadian: `en-CA` formatting (numeric dates read `2026-12-21`), and the `en` overlay respells American words (`colour`, `catalogue`). Keys stay the hash of the upstream literal.
- A new `toLocale*` call without `intlTag` fails `safeops-format-guard.test.ts`.
- Missing keys now crash a page in development and tests. That is intended.

## Client payload limit

The translation payload sent to the browser was limited to 650,000 characters per language. Translating every referenced key (10,508, including 841 first-party sentences found by `safeops-copy-audit.test.ts`) put French at 653,295. The owner agreed to raise the limit to 700,000 (`client-messages.test.ts`). Page weight is the cost: the payload rides in every page. A later change could stop shipping keys that only server code uses.

## Coverage gates

- `safeops-coverage.test.ts`: every worklist key (client manifest, worker keys, guide bodies) exists in both overlays; English-equal values are listed per language in `same-as-english.json`; placeholders match; each value formats through next-intl; no forbidden term (`terminology.json`).
- `safeops-copy-audit.test.ts`: a sentence-like literal in a copy position needs a catalogue key or a justified `safeops-copy-allowlist.json` entry (text that never reaches a user).
