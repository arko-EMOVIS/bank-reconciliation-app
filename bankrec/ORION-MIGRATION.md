# Moving the app to Orion

The app's look moves from **S4 Glass 2.0** to **Orion** (the owner's design system, repo `4RK0S4H4/Orion`, skill `orion`),
one phase per batch. Each phase ships as its own version with screenshots; the owner approves the direction before the
next one starts.

## Ground rules

- **The app is the app** (Orion decision 0053): every screen, its order and the app's own elements stay (the month
  picker, copy boxes, Money chips, the Rule chip, the tie-out sheet, the payee type-ahead). Each one is redrawn in Orion's
  style, never swapped for the nearest stock component or dropped.
- **Class names and `data-testid`s stay.** The browser checks in `scripts/` select by them. Where an element becomes an
  Orion component, it gets the `s4-` class beside its own class. The app's own class is never renamed.
- **Never edit Orion's files.** They are copied into `src/orion/` (see its README) and regenerated when Orion updates.
  The app's CSS is unlayered, so it wins over Orion's `@layer s4.*`. Defects in Orion are logged as issues on
  `4RK0S4H4/Orion` (label `from-app`). Workarounds go in `styles.css` with a comment linking the issue.
- **React owns the DOM.** `orion.js` is not loaded, because it rewires markup that React renders. Behaviours Orion's script
  would add (glass on scroll, dialogs that pop, menus, snackbars) are done in React with Orion's classes, tokens and
  motion patterns. Whether to load parts of `orion.js` later is a phase 5 question.
- **Accent:** Emovis `#ce0057` as the Orion seed (brand file `src/orion/brand.css`, variant auto). Surfaces neutral. One
  accent fill per job on a screen (decisions 0068, 0070, 0085).
- Labels stay as they are (Title Case already). A label change still has to be made in `exporters.ts` and in the checks too.

## Phases

| # | Phase | What changes | Status |
|---|---|---|---|
| 1 | Foundations | Orion CSS and Inter in `src/orion/`, Emovis brand file, every app token repointed to Orion roles (color, type, shape, spacing, motion, status). No shadows, no blooms, glass only on floating chrome. No markup changes. | Done (v9.25.0) |
| 2 | Shell | Side nav as an Orion rail (rows, hamburger, section titles, counts as trailing text / badges), top app bar (glass when scrolled; Import stays there as the one filled action), the phone note as an Orion banner (the phone has no bottom nav), banners as Orion banners, the Test Mode badge as a status. Plus the owner's brand dials. | Done (v9.26.0), waiting for the owner |
| 3 | Controls | Buttons (filled / tonal / text, one filled per area), icon buttons, fields (Quiet Box, the field corner: 8 with firm corners), selects (glass menu), chips and status pills (tints, never filled), segmented controls as the Ink Track (the company switcher already is, v9.26), copy boxes and Money chips redrawn from Orion's rules, tooltips, snackbars and the Undo bar. | Done (v9.27.0), waiting for the owner |
| 4 | Surfaces and screens | Panes and cards, tables as flat bands with `.s4-num` figures, lists inset, dialogs per decision 0064 (question + named answers; forms move to panels or in place), Import as a floating panel, then each screen: Dashboard, Transactions, General Ledger, Payments, Journal Entries, Clearing, Month End, Rules, Payees, Settings. | |
| 5 | Behaviour and polish | Motion through the ten patterns, focus never put in a field by script (0049), Escape and focus return (0065, 0073), skip link, states (loading, empty, error), Orion's page checker clean on `dist/index.html`, phone pass at 390. | |

## Open questions for the owner

- ~~**Brand dials.**~~ Decided (owner, 2026-12-08): Orion's "pro tool" pairing, `gray: cool`, `corners: firm`, compact
  density. Set on `<html>` in `index.html` (`data-gray="cool" data-corners="firm" data-density="compact"`) since v9.26.
- **Icons.** The app already uses Solar Bold Duotone (the same set as Orion), so nothing changes there.
- **Phase 3 judgment calls (v9.27), for the owner to confirm.** (1) Checkboxes are filled soft squares (corner 4), not Orion's filled
  circles (decision 0023), because the circles read as radio buttons (QA #22). (2) A pressed filter chip is `secondary-container`, not
  Orion's primary fill: Settings shows eight pressed company chips on one card. (3) "Suggested" is a neutral status with the accent
  stars, not a pink tint. (4) Menus that hold sentences use Orion's modal tint (90%) instead of the menu's 75%. Each is noted in
  `styles.css` and listed as an Orion gap.
