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
  motion patterns. Phase 5 kept it that way: focus, Escape, the skip link, the clipboard helper and the motion patterns are done in React and CSS (`orion.js` would rewire React's markup).
- **Accent:** Emovis `#ce0057` as the Orion seed (brand file `src/orion/brand.css`, variant auto). Surfaces neutral. One
  accent fill per job on a screen (decisions 0068, 0070, 0085).
- Labels stay as they are (Title Case already). A label change still has to be made in `exporters.ts` and in the checks too.

## Phases

| # | Phase | What changes | Status |
|---|---|---|---|
| 1 | Foundations | Orion CSS and Inter in `src/orion/`, Emovis brand file, every app token repointed to Orion roles (color, type, shape, spacing, motion, status). No shadows, no blooms, glass only on floating chrome. No markup changes. | Done (v9.25.0) |
| 2 | Shell | Side nav as an Orion rail (rows, hamburger, section titles, counts as trailing text / badges), top app bar (glass when scrolled; Import stays there as the one filled action), the phone note as an Orion banner (the phone has no bottom nav), banners as Orion banners, the Test Mode badge as a status. Plus the owner's brand dials. | Done (v9.26.0), waiting for the owner |
| 3 | Controls | Buttons (filled / tonal / text, one filled per area), icon buttons, fields (Quiet Box, the field corner: 8 with firm corners), selects (glass menu), chips and status pills (tints, never filled), segmented controls as the Ink Track (the company switcher already is, v9.26), copy boxes and Money chips redrawn from Orion's rules, tooltips, snackbars and the Undo bar. | Done (v9.27.0), waiting for the owner |
| 4 | Surfaces and screens | Panes and cards, tables as flat bands with `.s4-num` figures, lists inset, dialogs per decision 0064 (question + named answers; forms move to panels or in place), Import as a floating panel, then each screen: Dashboard, Transactions, General Ledger, Payments, Journal Entries, Clearing, Month End, Rules, Payees, Settings. | Done (v9.28.0 Journal Entries, v9.29.0 the rest) – see below |
| 5 | Behaviour and polish | Motion through the ten patterns, focus never put in a field by script (0049), Escape and focus return (0065, 0073), skip link, states (loading, empty, error), Orion's page checker clean on `dist/index.html`, phone pass at 390. | Done (v9.30.0) – see below |
| 6 | Native Orion | The app reads as built from scratch with Orion: Orion's own components (data table with `.s4-table-sort` and folding columns, top app bar title and actions, nav rail motion, tooltips, toggles, task panels) replace the tailored looks; `styles.css` keeps only the app's own elements and commented departures. Dark mode neutral (no `data-gray`). | Done (v9.31.0) – see below |
| 7 | Owner review polish | The owner's review of v9.31 at 1920 / 2560: typing into SAP Document boxes fixed (pen focus, whole-field hit area), field focus marks concentric with the field, month hint only while the wheel turns, neutral toggles, clear checkbox squares, Payments' description column, Month End and the reconciling items using the window, keyword chips wrapping, the Dashboard meter restored, a calm pass. | Done (v9.32.0) – see below |

## Open questions for the owner

- ~~**Brand dials.**~~ Decided (owner, 2026-12-08): Orion's "pro tool" pairing, `gray: cool`, `corners: firm`, compact
  density. Set on `<html>` in `index.html` since v9.26. **Gray fix (v9.31, Orion #17):** `data-gray="cool"` is removed, so dark mode is
  Orion's neutral gray; `index.html` now sets `data-corners="firm" data-density="compact"`.
- **Icons.** The app already uses Solar Bold Duotone (the same set as Orion), so nothing changes there.
- **Phase 3 judgment calls (v9.27), for the owner to confirm.** (1) Checkboxes are filled soft squares (corner 4), not Orion's filled
  circles (decision 0023), because the circles read as radio buttons (QA #22). (2) A pressed filter chip is `secondary-container`, not
  Orion's primary fill: Settings shows eight pressed company chips on one card. (3) "Suggested" is a neutral status with the accent
  stars, not a pink tint. (4) Menus that hold sentences use Orion's modal tint (90%) instead of the menu's 75%. Each is noted in
  `styles.css` and listed as an Orion gap.

## Phase 4 status (done: v9.28.0 Journal Entries, v9.29.0 the rest)

v9.28 did the Journal Entries screen; v9.29 the other screens, surfaces, tables, lists, dialogs and empty states. QA items from issue #303:

- **Fixed (v9.28):** #3, #6, #9, #32 – asserted by `scripts/v928_ui.mjs`.
- **Fixed (v9.29):** #5 (Clear Selection), #7 (Clearing sheet), #8 rest + #35 (Payments Text ellipsis, ID placeholder), #10 (WBS label and
  placeholder), #11 (Transactions columns), #12 (Dashboard pill and rows), #13 (dialogs see-through), #16 (SAP Document list), #17 (Matched
  section), #19 (card top line), #20 (Month End baseline and edge), #24 (Company Order), #25 (split JE switches), #30 (Companies label style),
  #31 (Open Items row), #33 (Export tiles) – asserted by `scripts/v929_ui.mjs`.
- **Verified, not reproduced:** #28 (dark-mode wedge at the detail pane's corner): 2x crops of every corner in dark, scrolled and not, show
  the page's surface outside the curve (`qa28-*.png` in the phase 4 screenshots). Worth a look on the owner's real screen.
- **Left for phase 5:** #30's focus part (the Name box is focused when New Rule opens, Orion 0049), motion, Escape / focus return, states.

### Departures recorded in v9.29 (for the owner)

- **Dialog tint 96% at every size** (Orion: 90% on desktop, 96% on a phone, decision 0064). The app's dialogs open over dense tables and pink
  tiles; at 90% their rows read through the words (QA #13). Scrim stays Orion's (16% light / 32% dark).
- **Clearing sheet** no longer draws the empty columns SAP's entry screen skips. The copied text still has them (it pastes into the right
  SAP columns); only the preview drops them.
- **Dashboard cards in a row share their row heights** (subgrid), so opening one card's details makes its neighbours as tall.
- **Transactions placeholder** "Search…" (was "Search text, amount, document…", now its tooltip): the long one pushed Open Items onto its own row.

### Dialogs that Orion 0064 would move to panels or pages (a later owner decision)

Orion 0064: a dialog only asks a question the app cannot go on without, with two or three named answers; forms go in place, to a panel or a
page. The app's dialogs, sorted:

- **Questions – stay dialogs:** Month End Doesn't Tie Out – Export Anyway? (App), Already in SAP? (Reconcile), Undo the clearing as well?
  (Unmatch), Change the Closing Day? (Month End), Remove … ? (Settings, people), the unsaved-data / backup-required / stopped-saving blocks
  (Backup, Safety, App), Restore from a Backup (Backup: replace or not).
- **Forms – Orion would make them panels or pages:** New Rule / Edit Rule and New / Edit Payment Rule (RulesSettings: a long form – a page
  or a task panel), Add / Edit Vendor / Customer (Vendors: a task panel), Import (ImportDialog: a floating task panel; Confirm Import and
  Import Summary are its later steps), Export Unmatched Items (Unmatched: pick a scope and a person, then export – a task panel or in place
  on Transactions), the data-choice screen on a new copy (Safety: a page on first run).

### Still open after phase 4

- The top bar's Import stays filled on screens that have their own filled action (Rules → New Rule, Payees → Add Vendor / Customer): Orion
  0070 would step one of them down. A small decision for the owner.
- Transactions at 1280: with fixed columns the Description column is about 150px (was up to 190); the full text shows on hover.

## Phase 5 status (done: v9.30.0)

- **Focus (0049)**: dialogs focus their own box, never a field (QA #30's focus part is fixed). Kept as the person's own act: Apply a Rule's
  search (their click on the button opens a search, 0087) and Import's drop zone (a button, so Ctrl+V pastes a file).
- **Escape and focus return (0065, 0073, 0076)**, **skip link (0084)**, **clipboard (0073)**, **motion (0046)**, **loading state** – details
  in `NOTES.md` → Behaviour. Asserted by `scripts/v930_ui.mjs`.
- **Phone pass at 390x844**, light and dark: the overview has no sideways overflow; the phone note and the card banners read whole.
- **Orion's page checker** on `dist/index.html`: app-side findings 79 → 5. Left, both for the owner / Orion:
  - The app's own glass on floating chrome (dialogs, menus, lists, toasts, tooltips, the collapsed rail's hint) uses `backdrop-filter`
    with Orion's glass tokens instead of `class="s4-glass"`: Orion's `.s4-glass` also turns the surfaces inside it into tints (fields and
    wells in dialogs would change) and turns nested glass solid. A recorded departure; adopting `.s4-glass` would be its own small round.
  - A false positive: the checker reads ExcelJS's own XML `writeText` method in the bundle as a direct clipboard call (to log on Orion).

### Departures recorded in v9.30 (for the owner)

- **Phone dialogs** pop (rise 16px and fade) at the bottom of the screen like a sheet, full width with top corners only; Orion 0064's
  inset card (16px from the edges, bottom corners too, grabber, swipe down) is not built – the phone only shows the overview.
- **A focus guard** (`useFocusGuard`) lands focus on main whenever a flow removes what had it – Orion asks each flow to release focus to
  a sensible place (`S4.util.release`); the guard is the app-wide net for React re-renders.

### Still open for the owner after phase 5

- **Transactions Description width at 1280** (#303 item 36): with fixed columns the Description column is about 150px (was up to 190);
  the full text shows on hover.
- **Two filled buttons on Rules and Payees**: the top bar's Import stays filled beside New Rule / Add Vendor / Customer (Orion 0070 would
  step one of them down).
- **Forms in dialogs**: New / Edit Rule, payment rules, Add / Edit Vendor / Customer, Import, Export Unmatched Items and the data choice are
  forms in dialogs; Orion 0064 would make them task panels or pages (list above).

## Phase 6 status (done: v9.31.0, Native Orion)

Owner's ask: "seem like we built it from scratch using Orion" – adapt anything too custom, keep every feature. `styles.css` went from
1542 to 915 lines; it keeps the app's own elements (copy boxes, Money chips, month picker, tie-out sheet, payee type-ahead…) and
the departures below, each commented. One more Orion file is vendored unmodified: `orion.data.min.css`.

### Decisions (owner delegated, 2026-12-09)

- **Transactions at 1280** (#303 item 36) – decided (owner delegated, 2026-12-09): Description takes the remaining width; low-priority
  columns carry `th[data-priority]` and fold away when the table is narrow (SAP Documents first, then Owner; Owner is still set with the
  number keys or in the open row).
- **Two filled buttons on Rules and Payees** – decided (owner delegated, 2026-12-09): New Rule / Add Vendor / Customer is the one filled
  button; the top bar's Import steps down to neutral elevated on those two screens (filled everywhere else).
- **Forms in dialogs** – decided (owner delegated, 2026-12-09): New / Edit Rule, payment rules, Add / Edit Vendor / Customer, Import,
  Export Unmatched Items and the data choice are Orion floating task panels; dialogs only ask a question with two or three named answers.
- **App glass vs `.s4-glass`** (#15) – decided (owner delegated, 2026-12-09): glass comes from Orion's classes (menus, tooltips, panels,
  dialogs, snackbars); custom glass only where no class applies (the collapsed rail's hover label).

### Departures kept (each commented in `styles.css`)

- Compact 8px cell padding on Transactions and Payments (the columns would not fit at 1280 otherwise).
- Task panels scroll only their body, so Save / Cancel stay in view on long forms.
- Wide panels (Import, Export Unmatched) over Orion's 560px: their tables would scroll sideways.
- Menus wider than 280px (Backup, history, Other): their rows hold sentences.
- Backup Required has one answer: the app cannot go on until a backup is saved.
- The collapsed rail's hover label is custom glass from Orion's tokens (no Orion class applies).
- The tie-in input drawn from field tokens (it sits inside a table cell).
- Settings headers and GL badges wrap (they overflowed their columns).
- Workarounds for Orion defects (below), each with its comment.

### Orion defects found (to log on `4RK0S4H4/Orion`, label `from-app`)

1. Checkbox / radio native input is 1px with `pointer-events: none`, though the CSS comment says it sits invisibly on top; clicks on the
   box only reach it through the label.
2. `.s4-top-app-bar > *` sets `color: on-surface`, which overrides a filled `.s4-button` placed straight in the bar (2.66:1); it works only
   inside `.s4-app-bar-actions`.
3. The collapsed rail's section titles shrink to 16px only once settled, so the items jump when the rail starts to expand (a mid-motion snap).

## Phase 7 status (done: v9.32.0, owner review polish)

Owner's review of v9.31 on 1920x1080 and 2560x1440 (twelve items). What changed is in `CHANGELOG.md` and `NOTES.md` (Styling rules →
Owner review polish); `scripts/v932_ui.mjs` holds the checks, starting with typing into every SAP Document box.

### Departures added (each commented in `styles.css`)

- Toggle buttons (`.s4-button[data-toggle]`) draw their pressed state as the neutral selection (0070 / 0082 / 0085) instead of Orion's
  inverse surface (neutral) or secondary container (tonal).
- Checkboxes draw the Soft Square checkbox.css describes (Orion issue #8).
- `main.tsx` does two jobs of Orion's scripts the app does not load: `data-s4-focus` (core.js) and the whole field as the hit area
  (text-field.js), the latter in the capture phase since app rows stop click bubbling (Orion issue #12 covers the focus part).
- Month End lays the balances card and the checks side by side only from 1900px of content (a container query), otherwise stacked full width.

### Orion defects found (to log on `4RK0S4H4/Orion`, label `from-app`)

4. A toggle `.s4-button[data-toggle][aria-pressed="true"]` with `data-color="neutral"` draws the inverse surface (a black slab beside the
   accent) and a tonal toggle the secondary container; neither is the neutral selection decisions 0070 / 0082 / 0085 ask for.
5. `.s4-text-field` puts its control in one grid column; without `text-field.js` a click on the field's padding or label row focuses
   nothing, and nothing in the CSS says so (a React app does not load the script). A CSS-only fallback (the control stretched over the
   box, or a documented requirement) would avoid the dead area.
6. `.s4-card` is a centred flex column, so an app element that is both a card and a row (a header with a title and a meter) collapses its
   flexible child to zero width and centres the rest; worth a note in the card README or a `data-layout="row"` variant.
