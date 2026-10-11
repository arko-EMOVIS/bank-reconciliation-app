# Bank Reconciliation – open and unconfirmed items (as of v8.1, 2026-10-11)

Nothing below has been confirmed by the user against real SAP. Each item says what the app does today, where the code is, and what has to be answered.

## 1. Final SAP paste format for the JE copy box – NOT CONFIRMED

Owner pastes the block straight into the SAP journal entry window as a table; the number of columns between values decides which field each value lands in. Plan: test live with an SAP window and Excel side by side, then fix the column layout. It may be company-specific (screen variant), so it can't be looked up.

**What it does now (provisional).** "Copy JE" puts two tab-separated rows on the clipboard, one per JE line, each ending in CRLF and 30 columns wide (A–AD). The layout copies the **JE Tool** tab of the accountant's rec workbook:

| Column | Field | Notes |
|---|---|---|
| A | Posting Date | first row only, written M/D/YYYY (see item 3) |
| B | GL | 8 digits |
| E | Amount | always positive, `1,234.56` with a thousands comma |
| H | Tax Jurisdiction | optional |
| J | Assignment | optional, blank unless filled in |
| L | Text | required |
| N | Company Code | e.g. 1279 |
| S | Cost Center | offset line only |
| AD | WBS Element | offset line only |

All other columns are empty tabs. No header row is copied.

**Code:** `jeCopyText()` in `src/JeSection.tsx` (marked PROVISIONAL), `JE_HEADER` and `jeToSheetRow()` in `src/core/je.ts`. The Journal Entries Excel export uses the same layout.

**Still to answer:** where the block is pasted (the JE Tool sheet, or straight into an SAP screen or upload template), the exact column order, whether a header row is needed, whether every line needs the date, and whether amounts may have a thousands comma.

The **Clearing** copy block is a separate format and was built from the user's Clearing sheet: columns D..N = GL, blank, Debit/Credit, amount, six blanks, text (`clearingTsv()` in `src/core/clearing.ts`). It hasn't been tested against SAP either, but it does match the user's sheet.

## 2. JE sign convention – PARTLY CONFIRMED (2026-10-11)

Owner: SAP accepts debit or credit on any row; owner prefers **debits first**, which is also the usual convention. Current behavior (debit row first) stays. Still unverified against real SAP: deposit and difference JEs.

### Original notes

**What it does now.** The pasted rows have no sign and no Dr/Cr marker. Both amounts are positive, and the **row order** is the only thing that says which side is which:
- Withdrawal (bank amount < 0): row 1 = offset GL (debit), row 2 = posting GL (credit).
- Deposit (bank amount > 0): row 1 = posting GL (debit), row 2 = offset GL (credit).
- Posting GL = the outstanding account (5119…) for companies that clear, otherwise the bank GL (1280).
- When a JE books only a matching difference, the amount is the difference (`coding.diffCents`), and its sign picks the order.

**Why it's only inferred.** Every example in the accountant's JE Tool tabs is a 401k withdrawal: expense GL 43730010 on row 1 with a positive amount, then 51193301 on row 2 with `=E2` (the same positive amount). No deposit, refund or difference JE appears in the history, so the deposit order and difference handling are guesses.

**Code:** `buildJe()` and `postingGL()` in `src/core/je.ts`. The on-screen preview (`JeTable` in `src/JeSection.tsx`) shows Dr/Cr, but the copied text doesn't include it.

**Still to answer:** does SAP take debit/credit from row order, or does it need posting keys (40/50), a Dr/Cr column, or signed amounts? Is the deposit order right? Confirm with the first real deposit JE and the first difference JE.

## 3. Date formats – RESOLVED (2026-10-11)

Owner confirmed SAP takes **M/D/YYYY with no leading zeros** (9/3/2026). Every copied date (Payments tab, table date chips, JE copy box column A) now uses this one format via `fmtSapDate()` in `src/ui.tsx`; display dates use `fmtDate()` in `src/core/util.ts` (same format).

## 4. Smaller open items carried from earlier versions

- **Not built:** batch payment file import; a Windows .exe wrapper (Tauri was discussed); importing bank screenshots with offline OCR.
- **Company 1280 (Puerto Rico)** has bank exports (BAI CSV) but no historical rec workbook, so replay doesn't cover its matching.
- **Replay misses** to look at someday: 4 wrong medium-confidence suggestions (two identical 401k amounts on the same day swapped, a Rippling tax line, an Unum line) and 10 lines with no suggestion. 3 of those have no accountant match either; of the other 7, six are 9/29–9/30 lines and one is a treasury transfer. Run `npm test` to list them.
- **`scripts/restore_test.mjs` is obsolete.** It predates the restore confirmation dialog and fails at that step. Restore is covered by `e2e2.mjs`. Delete it or rewrite it.
- **One-off design scripts that won't run as they are:** `icon_sets.py`, `icon_pick.py`, `final.py`, `res2.js` and `icons_sample.tsx` need icon packages that were only in a temp folder, and `chk.mjs` / `fs.mjs` open font-sample pages that aren't in the repo. They were only used to pick fonts and icons, and nothing depends on them.
