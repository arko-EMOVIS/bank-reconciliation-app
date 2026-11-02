# Bank Reconciliation – project notes (current: v9.12, 2026-10-24)

How the app works now and how to check it. Per-version detail (file/function/CSS names for each feature) is in `CHANGELOG.md`; open items are in `OPEN-ITEMS.md`.

## Start here (v9.12)
- `npm ci`, then `npm run build` → `dist/index.html` is the whole app.
- `npm run check:data` – replay + node checks (no browser). `npm run check:ui` – browser checks (Playwright drives Chromium/Edge; see `scripts/paths.mjs`). Expected (2026-10-24): replay 356/376 same SAP docs as the accountant (4 wrong, 10 none), 319/319 high-confidence correct; drcr_check 32 ✓; je_check 17 ✓; v2_check 25 ✓; jedoc_check 10 ✓; rules_kw_check 6 ✓; bai_check 13 ✓; backup_count_check 17 ✓; qa_batch_check 40 ✓; closing_check 48 ✓; parse_formats_check 52 ✓; safety_check 34 ✓; sep_check and sample_check pass. Browser: undo_check 25 ✓; delete_check 9 ✓; e2e2 37 ✓; v6_check 6 ✓; ux_check 41 ✓; flow_check 22 ✓; pay_e2e 11 ✓; font_check 13 ✓; chip_check 4 ✓; seg_trail_check 3 ✓; sweep clean; visual_check passed (theme parity + contrast on 18 screens, overflow at 5 sizes incl. 1280×800); qa_batch_ui 38 ✓; safety_ui 25 ✓; polish_ui 26 ✓; testmode_ui 27 ✓; jp_warn_ui 26 ✓; closing_ui 40 ✓. `scripts/paths.mjs` finds the cloud sandbox's Chromium by itself; elsewhere set `CHROME_PATH` or install Chrome/Edge.
- Test data: `testdata/` (masked; see `testdata/README.md`). Answer key: `testdata/answer-key.csv` (`npm run answer-key`).
- Open / unconfirmed decisions: `OPEN-ITEMS.md`.
- CI: `.github/workflows/checks.yml` runs the build, `check:data` and `check:ui` on every PR and push to `main`.
- Delivery: no hosted site, and Claude artifacts can't be published any more (org settings, 2026-10-23; see `CLAUDE.md` → Delivery). Merged `main` is the delivery; the owner gets a summary and screenshots. Work is tracked as GitHub issues and done in batches.
- Stack: React 19, TypeScript, Vite 8 + vite-plugin-singlefile, ExcelJS (export), SheetJS `xlsx` 0.20.3 from cdn.sheetjs.com (import), tsx for scripts, playwright-core for browser checks.

## What exists
Single-file offline web app (React + TypeScript + Vite), named **Bank Reconciliation** (~2 MB incl. ExcelJS and the embedded Inter font, no network calls). Data lives in the browser (IndexedDB), in downloaded backup files (`Bank-Reconciliation-backup-….json`), and optionally in a linked JSON data file. Tauri/.exe wrapper NOT built yet. emovis theme: logo, buttons #ce0057 with a solid darker border and pink glow, plain light / monochrome dark background, themed dropdowns. App font: Inter (embedded, SIL OFL) with open digits (ss01) + flat-top 3 (cv09) and tabular figures on all numbers. All Excel output in Aptos Narrow.

## The month-end workflow (v4, matches how the user works)
1. **Import** bank + SAP GL exports.
2. **Transactions = go down the list** (menu item "Transactions" since v9.3, view id `reconcile`; no typing needed). Each row has:
   - **Owner pills** (one per person, e.g. Arko | Steve) – click to assign; keys 1, 2… assign the selected row and move down. The owner remembered for the same description is shown dashed as a suggestion; "Assign N Suggested Owners" accepts them all. Imports no longer fill owners silently.
   - **Match / JE / Pay** buttons – Match accepts the suggested SAP match (also Enter); JE flags it for the Journal Entries tab (J); Pay flags it as a payment (P) – the payee is filled from memory if known, otherwise the name is typed on the Payments tab.
   - Owner filter (Everyone / each person / Unassigned) and "<person>'s Open Items" Excel export to send someone their list.
   - Lines assigned to someone else (Settings → "This Copy of the App Is Used By") get status "<Name>'s": they drop off my To Sort count (their entry, e.g. Steve's payroll/insurance) and only need matching once their entry shows up in SAP.
   - Variances ("Differs") are never booked on Reconcile – "Book It on Journal Entries" jumps there.
3. **Journal Entries** tab: fill in GL/text/WBS/cost center/assignment, copy for SAP (29-column SAP FB50 layout A–AC, confirmed 2026-10-12; see OPEN-ITEMS item 1), type posted doc # → auto-matches on next GL import.
4. **Payments** tab: Outgoing Payments / Incoming Payments (direction from the bank amount sign; party Vendor or Customer, so vendor refunds read "Payment from NAME" with a Vendor ID). Click-to-copy date, amount, bank GL, text, ID; posted doc # auto-matches.
5. **Clearing** (clearing companies only), 6. **Tie-out** (bank balance vs books), 7. **Export** rec workbook.
Dashboard checklist follows this exact order: Import → Assign → Match → Flag → Make JEs → Record payments → Clearing → Check balances → Export.

## Data safety and imports (v9.9, #138–#152)
- **One editor**: a tab holds a Web Lock while the app is open; a second tab shows "Already Open in Another Tab" with Use It Here (the first tab saves, stops and asks to reload). Every save also checks the `stamp` key in IndexedDB (and the data file's `lastModified`) and refuses to overwrite newer data (red banner + Reload). Closing/hiding the tab saves at once; the Note box saves while typing. A refused save shows a red "NOT saved" banner. Settings → Backups shows whether the browser protects the data (`navigator.storage.persist()`); the data file is the recommended hand-over.
- **Imports**: company comes from the account name in the bank file (then the file-name code). Same date + amount merges only from a bank file that covers the whole day; otherwise the row is added as a "Possible Duplicate" (Keep Both / Remove – Duplicate Import). Pasted identical rows are both kept; unreadable rows are listed. SAP lines are identified without their text, so a re-import updates text and the cleared flag; lines on another company's GL are left out. After Import the dialog shows a per-file summary until Done. Teaching a past workbook never re-adds a Bank Transaction already in the app.
- **Remove – Duplicate Import** (Other menu) removes one Bank Transaction with nothing on it; its key is remembered (`Store.removed`) so the export doesn't bring it back.
- **Past rec workbooks (#197)**: drop a finished month's rec workbook on Import like any file (type "Past Rec Workbook", company from the Clearing sheet / file name / SAP tab GL, changeable). It loads the Bank and SAP history and completes Month End from the bottom of the SAP tab (balances, ending date, SAP balance, statement complete when the activity adds up) and marks its Clearing-sheet lines as entered. A month whose workbook itself shows a variance (e.g. 1280 Oct: Unreported Details) shows that as "Off by" instead of tying.
- Unmatching a row whose clearing was entered asks whether to undo the clearing; an orphaned cleared SAP Document stays matchable ("Clearing Entered") and can be un-entered from the General Ledger. Month End lists Ignored / Nets to $0 (red note when Nets to $0 doesn't add up to 0.00); Ignored isn't "Matched". Restore asks for a backup of the current data first when it has unsaved changes.
- **v9.12 (#168–#175)**: unreadable browser data opens a recovery screen (Restore / Try Again / Download Raw Data) and nothing is saved over it. Open a Data File, Save to a Data File…, Reconnect and start-up never pick a copy by clock: when the browser copy and the file differ the user compares counts and chooses (with Save a Backup of Both First). Save a Backup resets the counter only when the save happened (save-file picker, or the user confirms "Did It Save?" after a plain download). Undo keeps the current settings and export marks. Imports read MM-DD-YYYY / YYYY.MM.DD dates, reject impossible dates, read decimal-comma amounts and list ambiguous ones ("12.345") and unreadable SAP rows as skipped; pasted Debit/Credit tables use a Balance column to tell the sign.

## Closing day and Month End (v9.12, #164–#187)
- **Closing day** (cut-off): per company and month, the last date whose Bank Transactions belong to that month's rec. Blank = last day of the month. Set on Month End (date picker, "Reset to Last Day"); allowed from the day after last month's closing day (never before the 1st) to the 10th of next month. Changing it asks first when rows move; nothing is unmatched; undoable.
- Rows dated after the closing day belong to next month's rec. They stay listed in their calendar month with the badge "After Closing Day – In Oct 2026" and are not in this month's balances (owner-approved 2026-10-24). A manual Carry To still overrides.
- Month End measures the bank balance as of the closing day: when the ending balance is for a later date it uses the bank file's daily balance (RBC/Santander running balance, BAI closing ledger), else ending balance less the later rows, and says so. SAP Documents posted after the closing day are listed separately and not counted. JE/payment copy dates are the closing day when the bank date is later. Warnings: "Closing Day Sep 30 – in 3 Days" from 5 days before, red "Closing Day Passed – Month End Not Tied" after it. Excel: "Period Ending …" + status.
- **Continuity**: last month's ending balance (as of its closing day) is shown next to the Beginning Balance (green / red "Doesn't Match Last Month by X") and used when the Beginning Balance is blank ("From Sep 2026"). No Beginning Balance = never "✓ Ties Out".
- Clearing companies tie on the cleared balance (the Clearing tab does not change it – #195; it is a log of what was entered in SAP, one entry per posting date and entry time, so a later transaction on an entered date is a second entry); the SAP Bank Balance (book) is the outstanding GL plus the cleared GL ("Use as SAP Bank Balance" adds them).
- Bank rows matched together (split / lump) have one difference per group.
- Export asks first when Month End doesn't tie; the workbook shows the status.
- An SAP import flags open lines that dropped out of SAP's open items (inside the export's dates): Keep as Is / Reversed in SAP / Cleared in SAP.

## Styling rules (v9.5, #122; S4 Glass 2.0 since v9.13)
- **S4 Glass 2.0** (repo `4RK0S4H4/s4-glass`, `toolkit/s4.css`): the token section of `src/styles.css` is the framework's light block, `:root[data-theme="dark"]` block, OKLCH `@supports` and no-blur fallback, with the Emovis trio `--accent #ce0057 / --accent-2 #8a0069 / --accent-light #ff5c9d`. Every other colour is derived from those three. The app's own token names (`--btn-bg`, `--nav-active`, `--sc-*`…) are aliases in one block underneath; change the look by changing framework tokens, not the aliases.
- Status chips (#110 option D) are the S4 status roles: To Sort → warn, Suggested → solid accent (#189), Matched / Nets to $0 → ok, Difference → bad, Journal Entry / Payment / Balances Tie · Work Open → accent, Carried / Ignored → mute. No other status colours.
- Font sizes use the named scale (`--fs-cap` 11 … `--fs-hero` 30, see the token block); weights 400/500/600/700 only. `--acc` is the accent as a line colour (the light tint in dark); `--accent` is the trio value.
- `python3 <s4-glass>/tools/check_css.py src/styles.css` must report 0 problems (dark-only component rules, colour or font-size literals, stray `!important`).
- No uppercase labels except the side-nav groups (RECONCILE, SETUP).
- Wording (#131): labels are Title Case – field labels, card/section/panel/dialog headings, table column headers, buttons, stat-card labels, tabs, menu items and badges. Capitalise major words; a, an, the, and, or, to, of, in, on, for, as, by stay lowercase unless first (a particle that ends the label or belongs to the verb is capitalised: "To Fill In", "Full Statement In"). Acronyms stay (SAP, GL, JE). Sentence case stays for empty-state headings that read as sentences, question-style dialog titles ("Delete all data?"), tooltips, hints/helper text, explanatory paragraphs, toasts and Excel status descriptions.
- **Any change to app labels or wording must be made in the Excel export too** (`src/exporters.ts`: Month End sheet, column headers, sheet names) and in the checks in `scripts/` that find elements or export cells by that text.
- Dark mode lives in one place: the `:root[data-theme="dark"]` token block in `src/styles.css`. `data-theme` is always "light" or "dark" (App.tsx `useTheme` + the inline script in `index.html`). Never add `prefers-color-scheme` rules or `[data-theme="dark"] .x` overrides – add a token to both blocks.
- Use tokens, not literals: colours, radii (`--r-*`) and spacing (`--s-*`). One rule per control type; no `!important`.
- Text must meet WCAG AA: faint text is `--text3`; pink text on a pink fill is `--accent-ink`; in dark mode pink is for fills only (`--accent-text` = text colour).
- Utilities instead of inline styles (#129): `gap-*`, `mt-*`, `fs-*`, `c-*`… in the utilities section at the end of `styles.css` (spacing on `--s-*`). `style={{…}}` only for values measured at run time.
- Table cells: one text size (14px values, 12px sub-lines and headers, 11.5px badges – #126). Negative brackets come from `Money` / `bracketText()` (`.brk` uses Inter's centred bracket forms, `case` – centred on the digits at every size).
- Narrow screens: `max-width` media rules only, so 1920/2560 never change. ≤1500px (1366×768) and ≤1300px (the owner's laptop, 1920×1200 at 150% = 1280×800, #128).
- Before/after screenshots: `TAG=before npm run qa:grid` on main, `TAG=after npm run qa:grid` on the branch, then `npm run qa:diff before after`. `visual_check.mjs` (in `check:ui`) guards theme parity, contrast and overflow.

## Other UI
- Settings → Companies & GL Accounts has a Lock toggle (#127): locked shows plain values so nothing is changed by accident; no password, remembered per browser.
- Input limits (v9.10): GL boxes digits only (8); SAP Document boxes digits only (max 10); Vendor / Customer ID digits only (max 6); Cost Center and WBS digits and dashes. Month End "−" lines show the list total (Bank − (x)), same in Excel.
- Every amount is a click-to-copy chip (copies unsigned 1,234.56; positives reserve the ")" width so columns line up).
- Every table sorts by clicking a header (asc → desc → default), except the Clearing preview (mirrors the SAP paste block) and the 2-line JE preview.
- Top bar: Backup menu (Save a Backup / Restore from a Backup… / changes since the last backup, grouped – v9.4; a clearing counts as one change – v9.6), Export rec, Import. The backup actions have these two names on every screen, and backup times one format ("Oct 23, 2026, 6:10 PM") – v9.11.
- Export file names use spaces: `09 2026 Emovis Tech US - Bank Reconciliation.xlsx`, `09 2026 Emovis Tech US Unmatched - Steve.xlsx` (v9.11).
- Settings → People: per-person company chips limit who is offered as owner for each company (#194; default all). × removes a person (not the one using this copy); if they own rows it asks first and their rows become unassigned. Undoable (v9.11).
- Rules: one fixed column grid shared by all company cards (v9.11).
- Phone: Dashboard overview only; one-row top bar; the welcome screen offers only Restore from a Backup… (v9.11).
- Nav: Dashboard · Reconcile (Transactions, General Ledger, Journal Entries, Payments, Clearing, Month End) · Setup (Rules, Settings).
- Coding Rules: grouped by company; keyword rules (any/all), direction, amount, coding.

## Workflow details (unchanged)
Imports (Santander, RBC, BAI, pasted rows, SAP line items; company from the account name in the file or the file-name code; bank account numbers never stored), auto-matching (1:1, batch, split, net-zero, near), carry-over to next month, clearing (one JE per posting date, D..N copy block), tie-out (1280 ties to current SAP balance, bank GL 51193303), rec export, versioned backups (DATA_VERSION 1 since v9 – see below).

## Validation
- Replay of 376 historical bank lines: 356 same SAP docs as the accountant; all 319 high-confidence correct.
- `npm run check:data`: `replay.ts`, `drcr_check.ts`, `je_check.ts`, `v2_check.ts`, `jedoc_check.ts`, `rules_kw_check.ts`, `sep_check.ts`, `sample_check.ts`, `bai_check.ts`, `backup_count_check.ts`, `desc_check.ts`, `qa_batch_check.ts`, `closing_check.ts` (closing day, continuity, split differences, missing SAP lines), `parse_formats_check.ts` (dates, amounts, Debit/Credit), `safety_check.ts` (undo vs settings, backup confirm, data-file compare, unreadable data).
- `npm run check:ui` (needs `dist/` built): `undo_check`, `delete_check`, `e2e2`, `v6_check`, `ux_check`, `flow_check` (assign/match/flag workflow + forced backup; run with W=2560 H=1440 for 1440p screenshots), `pay_e2e`, `font_check`, `chip_check`, `sweep`, `seg_trail_check`, `visual_check`, `qa_batch_ui` (two tabs, saving on close, failed save, pasted rows, possible duplicate, re-dated row, month box, clearing + unmatch, missing company, restore, teach after import), `safety_ui` (backup confirm, data-file confirms, unreadable data), `polish_ui` (dialogs, focus, 1280 layout, buttons, search), `testmode_ui`, `jp_warn_ui` (J/P question, phone Dashboard), `closing_ui` (closing day, continuity, Export Anyway, missing SAP lines).
- User reviews screenshots at 2560×1440 (1440p monitor).

## Open items
See `OPEN-ITEMS.md` (JE paste format, JE sign convention, date formats, not-yet-built features).
