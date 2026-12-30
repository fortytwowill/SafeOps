# Design brief

Checked against `fc6d823c` on 2026-12-23.

## Three words and the audience

**Dense, calm, scannable.** These words come from the web app rules in [`AGENTS.md`](../../AGENTS.md).

The audience is site crews, supervisors and safety staff. They often use a phone or tablet outdoors, sometimes with gloves and a weak signal. Office staff use the same screens on a desktop, with long lists and filters.

## References

- The mark is a white shield outline wearing an orange hard hat on a navy tile. The paths are in `apps/web/src/components/brand-mark.ts`; the logo is `.github/assets/safeops-logo.svg` and `.github/assets/safeops-logo-dark.svg`.
- The blue scale is the Mantine blue scale, shared with the sibling projects Waycheck and iCTRL. The shared UI kit is moving to Mantine components one group at a time (ADR 0015).
- The in-house kit `packages/ui` is the reference for every component. Icons come from `lucide-react` only.
- The product name is always rendered as **SafeOps** through `packages/safeops-brand`.

No outside product is recorded as a visual reference.

## Colours

Upstream class names say `teal`, but they render blue ([ADR 0007](../adr/0007-alias-the-teal-palette-to-safeops-blue.md)). Write `teal-*` for the brand colour and do not add a second one.

| Role                  | Light                                  | Dark          | Source                       |
| --------------------- | -------------------------------------- | ------------- | ---------------------------- |
| Primary               | `#1971c2`                              | `#4dabf7`     | `packages/ui/src/styles.css` |
| Primary button        | `#1971c2`, hover `#1864ab`, white text | Same as light | `packages/ui/src/button.tsx` |
| Accent text and links | `#1971c2`                              | `#74c0fc`     | `teal-700`, `teal-300`       |
| Background            | `#ffffff`                              | `#111827`     | `packages/ui/src/styles.css` |
| Card surface          | `#ffffff`                              | `#0f172b`     | `packages/ui/src/card.tsx`   |
| Text                  | `#111827`                              | `#f3f4f6`     | `packages/ui/src/styles.css` |
| Muted text            | `#6b7280`                              | `#9ca3af`     | `packages/ui/src/styles.css` |
| Border                | `#e5e7eb`                              | `#374151`     | `packages/ui/src/styles.css` |
| Error                 | `#dc2626`                              | `#dc2626`     | `packages/ui/src/styles.css` |
| Warning               | `#d97706`                              | `#d97706`     | `packages/ui/src/styles.css` |
| Success               | `#16a34a`                              | `#16a34a`     | `packages/ui/src/styles.css` |
| Focus ring            | `#339af0`                              | `#339af0`     | `teal-500`                   |

Brand scale from `apps/web/src/app/safeops-theme.css`:

| Step | Hex       | Step | Hex       |
| ---- | --------- | ---- | --------- |
| 50   | `#e7f5ff` | 600  | `#1c7ed6` |
| 100  | `#d0ebff` | 700  | `#1971c2` |
| 200  | `#a5d8ff` | 800  | `#1864ab` |
| 300  | `#74c0fc` | 900  | `#004480` |
| 400  | `#4dabf7` | 950  | `#00294f` |
| 500  | `#339af0` |      |           |

Most components use Tailwind's own `slate`, `red`, `amber` and `green` classes, not the tokens above. Tailwind 4.3.5 defines those in OKLCH. The hex values below were computed from its `theme.css`. "Clipped" marks a colour outside sRGB, so a wide-gamut screen can show it slightly brighter.

| Class                   | Hex                                 | Used for                          |
| ----------------------- | ----------------------------------- | --------------------------------- |
| `slate-50`              | `#f8fafc`                           | Light page areas, disabled fields |
| `slate-200`             | `#e2e8f0`                           | Light card and table borders      |
| `slate-300`             | `#cad5e2`                           | Light field borders               |
| `slate-400`             | `#90a1b9`                           | Placeholder text, dark muted text |
| `slate-500`             | `#62748e`                           | Light muted text                  |
| `slate-700`             | `#314158`                           | Dark field borders                |
| `slate-800`             | `#1d293d`                           | Dark card borders                 |
| `slate-900`             | `#0f172b`                           | Light text, dark cards            |
| `slate-950`             | `#020618`                           | Dark page areas                   |
| `red-600`               | `#e7000b` (clipped)                 | Destructive button                |
| `red-700`               | `#c10007` (clipped)                 | Error text on light               |
| `amber-50`, `amber-800` | `#fffbeb`, `#973c00` (both clipped) | Warning badge                     |
| `green-50`, `green-800` | `#f0fdf4`, `#016630`                | Success badge                     |

The SafeOps wordmark uses a gradient at 105 degrees from `hsl(208 90% 52%)` (`#168cf3`) to `hsl(28 92% 54%)` (`#f6831e`). It becomes plain text in forced-colours mode. Use it for the wordmark only.

The person can choose the `light`, `dark` or `system` theme. The choice is kept in `localStorage` under `theme` and applied before the first paint. Signed-out pages follow it too. How the theme is wired is in [the frontend guide](../FRONTEND.md).

## Fonts and sizes

Text uses **Allo**, from the `allo-font` package. Codes and references use **JetBrains Mono**, through `next/font/google`. `apps/web/src/app/layout.tsx` loads both, with system fonts as a fallback.

| Use                           | Size and weight                  |
| ----------------------------- | -------------------------------- |
| Card title                    | 18 px, semibold                  |
| Drawer title                  | 16 px, semibold                  |
| Body, buttons, labels, tables | 14 px; buttons and labels medium |
| Fields below 640 px wide      | 16 px, so iOS does not zoom      |
| Badges                        | 12 px, semibold                  |
| Mobile tab labels             | 10 px, medium                    |

## Buttons, fields, cards and menus

| Element     | Rules                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Button      | Variants: default, outline, ghost, destructive, secondary, link. Heights: small 32 px, medium 40 px, large 44 px, icon 40 by 40 px         |
| Field       | 40 px high, 1 px border, 12 px side padding. On touch screens and widths up to 640 px, fields inside `.ff-surface` are at least 48 px high |
| Text area   | At least 80 px high, or 96 px inside `.ff-surface` under the same condition                                                                |
| Select      | Always `Select` or `SearchSelect`, never a bare native menu. A dropdown on desktop, a sheet from the bottom on small screens               |
| Card        | White or dark surface, 1 px border, small shadow, 24 px padding. Clickable cards lift slightly and work from the keyboard                  |
| Table       | Border, horizontal scroll, 12 px cell padding. Always has search, relevant filters and pagination                                          |
| Badge       | Full pill: default, secondary, outline, destructive, warning, success                                                                      |
| Drawer      | Opens over a dimmed page, with header, scrolling body and footer actions                                                                   |
| Page header | Title, description and actions. On small screens the actions fold into a "More actions" button                                             |
| Main menu   | Sidebar from 1024 px wide, and it can collapse. Below that, up to four tabs and a Menu button at the bottom                                |
| Messages    | Toasts at the top right                                                                                                                    |

## Corners and spacing

- Corners: 6 px for buttons and fields, 8 px for cards and tables, 12 px for empty states and error cards, full for badges.
- Spacing uses 4 px steps. Pages use 12 to 16 px of padding on small screens and 24 px from 640 px.
- Content is at most 1,536 px wide.
- Breakpoints: 640, 768, 1024, 1280 and 1536 px.
- Card shadow: `0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`.

## Usability

- Contrast computed from the hex values: white on the primary button is 5.02:1 and on hover 6.09:1. `slate-500` text on white is 4.76:1. All pass 4.5:1 for normal text.
- `slate-400` on white is only 2.63:1. Use it for placeholders, never for information. `slate-500` on a dark card is 3.74:1, so use `slate-400` there.
- Every control keeps a visible 2 px focus ring.
- Do not show a state by colour alone. Add words or an icon.
- Respect reduced motion. Do not add an animation that is required to understand the page.
- Design for touch and small screens first, and keep both themes working.
- Write short sentences. Add new text in English, Canadian French and Latin American Spanish at the same time.
- Known gap: the form renderer does not link labels to fields with `htmlFor`, and does not set `aria-invalid` or `aria-describedby` on errors ([ADR 0005](../adr/0005-keep-the-in-house-form-engine-not-formily.md)).

## States

| State          | Appearance                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------- |
| Hover          | Darker fill, or a light grey fill for quiet buttons                                                      |
| Pressed        | Darker again, and the button shrinks to 98% unless motion is reduced                                     |
| Focus          | 2 px blue ring; fields also get a blue border                                                            |
| Disabled       | 50% opacity and no pointer                                                                               |
| Invalid        | Red border and red ring                                                                                  |
| Loading a page | Skeleton blocks with a 1.5 second shimmer. The mark appears only after 0.3 seconds                       |
| First start    | Splash with the mark for about 2.4 seconds, once per tab. It leaves after 4 seconds even without scripts |
| Saving         | The button is disabled and its text changes, for example "Working…"                                      |
| Empty          | Dashed box with an icon, a title, one sentence and, when allowed, the first action                       |
| Error          | Card with a red border, a plain explanation, a reference code and "Try again"                            |

## Family rules

Shared by iCTRL, Waycheck, WrenchIO and SafeOps. A difference from a rule is listed under "Deliberate differences".

1. **Primary colour.** Mantine blue 8, `#1971c2`, in light and dark. White text on it measures 5.02:1.
2. **Text contrast.** Every text colour measures at least 4.5:1 on the surface it sits on. That includes grey secondary text, placeholders, error text and the words in coloured badges.
3. **Spacing.** 8, 12, 16, 24, 32 px.
4. **Corners.** 8 px.
5. **Icons.** lucide only. No emoji.
6. **Fonts.** Allo for text, JetBrains Mono for codes. The app serves them itself.
7. **Buttons.** One filled blue action per view. Other actions are outlined (`default`). A delete trigger is quiet red (light or subtle); its confirm button is filled red. Cancel sits left of confirm.
8. **Confirmations.** A confirmation with no text field sits on the bottom edge on phones. A form never does.
9. **Target size.** On a touch screen every control is at least 44 px and field text is 16 px. With a mouse nothing is under 24 px.
10. **Headings.** One `h1` per page, drawn at 26 px, weight 600, plain colour. Sections are `h2` at 18 px. The gradient is for the wordmark and the 404 number only.
11. **Phones.** A list is cards or blocks, not a table that scrolls sideways. Navigation is a bottom tab bar plus a menu.
12. **Toasts.** Bottom right, above the tab bar. A red toast stays until closed. Green and yellow toasts close themselves.
13. **Saved.** A form that stays on screen confirms on its own Save button: a check and "Saved" for 2 s. A dialog that closes confirms with a green toast.
14. **Lists.** Loading shows placeholder rows. Empty shows one sentence and the first action. A failed load shows the reason and "Try again".
15. **Status.** A badge with a colour and a word. Never colour alone.
16. **Capitals.** Sentence case for labels, buttons and titles. Product names and glossary terms keep their capitals.
17. **Lines.** Field edges measure at least 3:1. Other lines stay light.
18. **Motion.** 150 to 220 ms, ease-out, only to show a change of state. Reduced motion is respected.
19. **Disabled.** A submit button is not disabled for missing input; the form says what is missing. Applies to new forms.
20. **Forms.** One column on phones. Two columns only on wide screens, for long forms.
21. **Style name.** "Swiss-leaning soft minimal: strict grid, one sans, one blue accent, borders not shadows."
22. **Choices.** Up to five options are shown side by side (segmented control or radios). Six to fifteen use a dropdown. A longer list can be searched by typing. Applies to new forms.

## Deliberate differences from the family

| Rule | SafeOps                                                                                                                                                                              | Why                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 1    | Dark primary is `#4dabf7`                                                                                                                                                            | Upstream palette, aliased by ADR 0007                                             |
| 7, 8 | Drawers and a promise-based `confirmDialog`; no bottom sheet                                                                                                                         | Upstream `packages/ui`                                                            |
| 8    | Two `window.confirm` calls: `apps/web/src/components/custom-fields/custom-fields-designer-drawer.tsx:233`, `apps/web/src/app/(app)/hazard-assessments/_crew-signature-drawer.tsx:37` | Upstream files                                                                    |
| 9    | Small buttons are 32 px on touch outside field forms                                                                                                                                 | Upstream `packages/ui/src/button.tsx` (340 uses)                                  |
| 12   | Toasts sit top right and close after 4 s, red ones too                                                                                                                               | Phone forms have a sticky footer at the bottom; a bottom toast would cover Submit |
| 13   | Saving confirms with a toast                                                                                                                                                         | Upstream forms                                                                    |
| 16   | Title Case navigation labels and uppercase table headers                                                                                                                             | Upstream message catalogue and `packages/ui/src/table.tsx`                        |
| 5    | Emoji glyphs on about 10 lines                                                                                                                                                       | Upstream files                                                                    |
| 18   | Press scale is 0.98                                                                                                                                                                  | Upstream `packages/ui/src/button.tsx`                                             |

## Open questions

1. Is WCAG 2.2 level AA a requirement? No target is recorded.
2. When will the form renderer's label and error links be fixed?
3. Should components move from the `slate`, `red` and `green` classes to the shared tokens, so there is one grey and one red?
4. Should a tenant's logo and colour also change the app itself? Today `tenants.branding` is used for output such as reports, badges and public checks.
5. Has the app been tested outdoors, with gloves, on the devices crews use? No record exists.
