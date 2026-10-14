# Bank Reconciliation app – handoff (v1 2026-09-29 … v8 2026-10-10, v8.1 2026-10-11)

## Start here (v8.1)
- `npm install`, then `npm run build` → `dist/index.html` is the whole app (same file as `Bank-Reconciliation.html`).
- `npm run check:data` – replay + node checks (no browser). `npm run check:ui` – browser checks (Playwright drives Chromium/Edge; see `scripts/paths.mjs`). Expected: replay 356/376 same SAP docs as the accountant, 319/319 high-confidence correct; v2_check 24 ✓; undo_check 17 ✓; e2e2 29 ✓; ux_check 35 ✓; flow_check 15 ✓; pay_e2e 9 ✓; font_check 13 ✓; v6_check 6 ✓; sweep clean.
- Test data: `testdata/` (masked; see `testdata/README.md`). Answer key: `testdata/answer-key.csv` (`npm run answer-key`).
- Open / unconfirmed decisions: `OPEN-ITEMS.md`.
- Stack: React 19, TypeScript, Vite 8 + vite-plugin-singlefile, ExcelJS (export), SheetJS `xlsx` (import), tsx for scripts, playwright-core for browser checks.

## What exists
Single-file offline web app (React + TypeScript + Vite), named **Bank Reconciliation** (`Bank-Reconciliation.html`, ~2 MB incl. ExcelJS and the embedded Inter font, no network calls). Data lives in the browser (IndexedDB), in downloaded backup files (`Bank-Reconciliation-backup-….json`), and optionally in a linked JSON data file. Source: this repo (`npm i && npm run build`). Tauri/.exe wrapper NOT built yet. emovis theme: logo, buttons #ce0057 with a solid darker border and pink glow, plain light / monochrome dark background, themed dropdowns. App font: Inter (embedded, SIL OFL) with open digits (ss01) + flat-top 3 (cv09) and tabular figures on all numbers. All Excel output in Aptos Narrow.

## The month-end workflow (v4, matches how the user works)
1. **Import** bank + SAP GL exports.
2. **Reconcile = go down the list** (no typing needed). Each row has:
   - **Owner pills** (one per person, e.g. Arko | Steve) – click to assign; keys 1, 2… assign the selected row and move down. The owner remembered for the same description is shown dashed as a suggestion; "Assign N suggested owners" accepts them all. Imports no longer fill owners silently.
   - **Match / JE / Pay** buttons – Match accepts the suggested SAP match (also Enter); JE flags it for the Journal Entries tab (J); Pay flags it as a payment (P) – the payee is filled from memory if known, otherwise the name is typed on the Payments tab.
   - Owner filter (Everyone / each person / Unassigned) and "<person>'s open items" Excel export to send someone their list.
   - Lines assigned to someone else (Settings → "This copy of the app is used by") get status "<Name>'s": they drop off my To sort count (their entry, e.g. Steve's payroll/insurance) and only need matching once their entry shows up in SAP.
   - Variances ("Differs") are never booked on Reconcile – "Book it on Journal Entries" jumps there.
3. **Journal Entries** tab: fill in GL/text/WBS/cost center/assignment, copy for SAP (29-column SAP FB50 layout A–AC, confirmed 2026-10-12; see OPEN-ITEMS item 1), type posted doc # → auto-matches on next GL import.
4. **Payments** tab: Outgoing payments / Incoming payments (direction from the bank amount sign; party Vendor or Customer, so vendor refunds read "Payment from NAME" with a Vendor ID). Click-to-copy date, amount, bank GL, text, ID; posted doc # auto-matches.
5. **Clearing** (clearing companies only), 6. **Tie-out** (bank balance vs books), 7. **Export** rec workbook.
Dashboard checklist follows this exact order: Import → Assign → Match → Flag → Make JEs → Record payments → Clearing → Check balances → Export.

## Other UI
- Every amount is a click-to-copy chip (copies unsigned 1,234.56; positives reserve the ")" width so columns line up).
- Every table sorts by clicking a header (asc → desc → default), except the Clearing preview (mirrors the SAP paste block) and the 2-line JE preview.
- Top bar: Backup menu (Save a backup / Restore from a backup…), Export rec, Import.
- Nav: Dashboard · Month end (Reconcile, Journal Entries, Payments, Clearing, Tie-out) · Look up & set up (GL, Coding Rules, Settings).
- Coding Rules: grouped by company; keyword rules (any/all), direction, amount, coding.

## Workflow details (unchanged)
Imports (Santander, RBC, BAI, pasted rows, SAP line items; company from file-name code; bank account numbers never stored), auto-matching (1:1, batch, split, net-zero, near), carry-over to next month, clearing (one JE per posting date, D..N copy block), tie-out (1280 ties to current SAP balance, bank GL 51193303), rec export, versioned backups (DATA_VERSION 2; new fields optional: payment.party, prefs.me, route, jeDoc…).

## Validation
- Replay of 376 historical bank lines: 356 same SAP docs as the accountant; all 319 high-confidence correct.
- Browser checks: `e2e.mjs`, `e2e2.mjs`, `pay_e2e.mjs`, `font_check.mjs`, `ux_check.mjs`, `flow_check.mjs` (assign/match/flag workflow; run with W=2560 H=1440 for 1440p screenshots); node checks `v2_check.ts`, `jedoc_check.ts`, `rules_kw_check.ts`, `replay.ts`.
- User reviews screenshots at 2560×1440 (1440p monitor).

## Open items
See `OPEN-ITEMS.md` (JE paste format, JE sign convention, date formats, not-yet-built features).

## v5 (2026-10-09 evening)
- Dark mode: subtle black gradient (faint pink/purple corner glow) with slightly more transparent glass surfaces. (A blurred giant-logo background was tried and rejected.) Light mode unchanged.
- Dashboard: no step checklist. Header "N of M companies reconciled" + one card per company: bank balance (Tie-out ending balance, else last statement balance), SAP cleared/bank balance, difference, status (Reconciled / Balances tie · work open / Doesn't tie / In progress / No data), match progress, counts of to sort / JEs / payments / clearing dates (click to jump).
- Forced backups: reminder banner at 25 changes (setting), and at 75 changes (setting) a blocking "Time for a backup" dialog until a backup is saved.
- Reconcile panel: Match (GL list) · Journal Entry = "Needs a journal entry" checkbox + optional details (dim until clicked, saved on blur; partial details allowed) · Payment = checkbox + optional vendor/customer name · Other = dropdown (nets to $0 / record next month / ignore).
- JE rules: GL must be exactly 8 digits (input keeps digits only, max 8; save blocked otherwise). Field order GL · Text / Cost center · WBS Element/Project # / Assignment. Assignment no longer defaults to the text. A JE is "ready" only with a valid GL + text.
- Journal Entries table: copyable date, text, "Copy JE" (whole SAP entry) and an SAP doc # box per row (Enter saves → posted). Detail step 2 = three copy boxes (Date, Text, SAP entry table). Copy boxes turn pink once copied and stay pink for the session.
- Payments: Date · Text (editable, defaults "Payment to/from NAME" or "Payment to ") · Bank GL · Amount · ID (editable + copy) · Bank description · SAP doc # · "To JE" / Open. Leaving an empty doc # box no longer marks anything posted.
- Dates in tables are click-to-copy (MM/DD/YYYY).
- Sweep script `scripts/sweep.mjs` screenshots every tab at 1920×1080 and 2560×1440, light and dark, and flags sideways scrolling, clipped buttons and console errors.

## v6 changes
- Copying a JE no longer moves the row: derive only flips JE rows to "suggested/matched" after a SAP doc # is recorded (jeState 'posted'), never on 'exported'.
- Reconcile row **Match** is always clickable: clears JE/Pay flag, accepts the suggestion or opens the Match tab.
- Reconcile filters: main (All / Still to match / Matched; default Still to match) + sub chips (To sort, Journal Entry, Payments, Next month).
- `Money` chips display (1,234.56) but copy -1,234.56 for negatives (Payments tab copy boxes stay unsigned for SAP).
- Top bar: Backup is primary (pink glow), Import secondary, Export = Excel logo icon button (aria-label "Export the rec to Excel").
- Dark mode: soft colored glows on buttons/chips (strong only on primary); `.sect` styling fixed outside `.panel` (JE detail was a flat square slab).
- Class `.main` is global layout — don't reuse for chips (use `.mainf`).
- v6.1: dark-mode "backlight" = radial-gradient `::before` (z-index -1, no stacking context on buttons) behind the glass; only pink elements get it, very faint (Import, active filter, due Backup pulse `backlight` keyframes). Import primary again; Backup normal, pulses when a backup is due; sun/moon theme toggle in top bar.
- v6.2: Reconcile panel tabs redesigned (.ptabs: icon-over-label cards, pink active, dot for flagged JE/Payment); filter pill group renamed .mainseg (.seg is the old 3/4-col class).
- v6.3: left nav = pink filled active item (gradient in dark), 40px items; JE step circles solid pink 26px; dashboard card type scale up.
- v6.4: Export button reads 'Export' (Excel logo); nav active uses logo gradient (#d9005b→#8a0069); glows quieter. Icon sample: scripts/icons_sample.tsx → deliver/icon-sample.html (Remix Icon 4.6 line/fill).
- v7: Icons switched to Solar (CC BY 4.0). src/icons.ts is generated by scripts/mkicons.cjs from @iconify-json/solar (SOLAR.line = Linear, SOLAR.duo = Bold Duotone). `<Icon name duo />` uses Bold Duotone – used only on left nav, Reconcile panel tabs (22px), welcome Import/Restore buttons and the pink 'suggestion' sparkle; everything else is Linear. Nav: Tie-out = calculator-minimalistic, GL = notebook, Coding Rules = magic-stick, Match tab duo = link-circle. Excel Export uses ExcelLogo in App.tsx, redrawn in Solar Bold Duotone style (front tile #1d7a46 with X, faded #2fbf71 sheet behind; .xl-back opacity .5 light / .62 dark). Keyboard hints are keycaps (`<kbd className="kbd">`, `.keys .kh` groups, `.kbd.on-pri` inside pink buttons, Enter shows ↵). Screens: deliver/screens/v7/.
- v8: Undo/redo rebuilt. src/history.ts: `nav` (current view/entity/month/selected row/panel tab — App patches view/entity/ym during render; Reconcile + Jes patch txnId on selection; Reconcile Panel patches mode), `describe(prev,next,preferTxn)` turns a data diff into a plain label ("Flag as payment – FEDERAL EXPRESS…", "Match 40", "Edit note", "Import", "Restore a backup"), `goTo(loc)` fires `br-goto`. store.set() pushes a Step {state,label,detail,loc,at,key}; same-key edits within 4 s merge (typing a note/JE = one step); 100-step cap; setMeta(exportedAt) is history:false; explicit labels for restore/reset. undo()/redo()/undoTo(n)/redoTo(n) restore and call goTo. App handles br-goto: sets company/month/view, bumps `epoch` (content key → screens remount so fields show restored values), selects the row (Reconcile via focusId+focusTick, widening filters only if they hide it; Jes via jeFocus), re-opens the panel tab (br-mode) only if the change was made on the open row, falls back to Reconcile when the row has left Jes/Payments, then scrolls to and flashes the row (`.undo-flash`). Global Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z in App (not while typing in a box; the old Reconcile-only Ctrl+Z was removed). UndoBar.tsx: undo, redo and history (clock) buttons; tooltips name the step and where; history menu lists redo-able (struck through) above "You are here" and undo steps below, picking one undoes/redoes back to it. Toasts accept an action button (useToast().show(text,{label,run})): "Undone: … [Redo]". Rows carry data-txn on Jes/Payments. Test: scripts/undo_check.mjs (17 checks). Screens: deliver/screens/v8/.

- v8.1 (2026-10-11): tooling only – the built app is byte-identical to v8. All scripts read test data from `testdata/` and write to `out/` through `scripts/paths.mjs` (was hard-coded sandbox paths). Browser checks find Chromium via CHROME_PATH, the sandbox path, or installed Edge/Chrome. Masked test data added (`testdata/`), duplicate uploads dropped so file choice is deterministic; replay ties broken by file name. New `scripts/answer_key.ts` → `testdata/answer-key.csv`. `@iconify-json/solar` is now a devDependency (`npm run icons` regenerates `src/icons.ts`, verified identical). Added `.gitignore`, `npm run check:data` / `check:ui`, `scripts/paste_check.ts` (parse a pasted-rows file) and `scripts/dump_sheet.py` (print a sheet range). `OPEN-ITEMS.md` written.

- v8.2 (2026-10-12): JE paste = confirmed FB50 layout (29 cols A–AC, no date/header/Dr-Cr; tax jurisdiction lookup; company code on every line). Clearing paste leaves Debit/Credit blank. JE form: GL 60000000–99999999 (non-zero amount) requires Assignment + one of Cost center/WBS (`codingProblems`, `COST_OBJECT_GL`). Backup/export saves go through `src/saveFile.ts` (uses the artifact viewer's `downloads` capability when present). Undo/redo message now pops up under the undo buttons (`UndoBar.tsx`). New check `scripts/je_check.ts`.
