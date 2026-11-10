# Bank Reconciliation – open and unconfirmed items (as of v9.12, 2026-10-24)

Nothing below has been confirmed by the user against real SAP. Each item says what the app does today, where the code is, and what has to be answered.

## 1. JE / Clearing paste format for SAP FB50 – CONFIRMED (2026-10-12)

The owner confirmed the layout in live SAP FB50 using the JE_Tool sheet. "Copy JE" puts one tab-separated row per JE line on the clipboard: **29 columns (A–AC), CRLF row ends, no header row, no date column, no Dr/Cr** (posting date is set on the SAP header; Dr/Cr is picked by hand, debit line first).

| Column (0-based) | Field | Notes |
|---|---|---|
| A (0) | GL | 8 digits |
| D (3) | Amount | always positive, `1,234.56` (thousands comma, 2 decimals) |
| G (6) | Tax Jurisdiction | only on lines whose GL is 60000000–69999999; per company, editable in Settings → Companies & GL accounts (`Entity.taxJurisdiction`, since v9): defaults 1279 and 1391 = `010000000`, 1320 = `CA00`, 1280 = `00660000000`; blank = none (the JE screen warns) |
| I (8) | Assignment | offset line only |
| K (10) | Text | |
| M (12) | Company Code | on every line |
| R (17) | Cost Center | offset line only; a line has a cost center **or** a WBS, never both |
| AC (28) | WBS Element | offset line only |

The bank/outstanding line carries only GL, amount, text and company code. Rules for GL 60000000–99999999 with a non-zero amount (Assignment required; Cost center or WBS required, not both) live in `COST_OBJECT_GL` / `codingProblems()` in `src/core/je.ts` and apply to the form, saving, ready-status and line generation. Check: `scripts/je_check.ts` (exact tab counts, tax jurisdiction, requirements).

**Code:** `jeToSheetRow()` / `jeCopyRows()` / `JE_COL` in `src/core/je.ts`; `jeCopyText()` in `src/JeSection.tsx`. The Journal Entries Excel export ("JE Tool" sheet) uses the same 29 columns, with a header row.

**Clearing** copy block (`clearingTsv()` in `src/core/clearing.ts`): GL, blank, blank (Debit/Credit column kept but empty – SAP can't take it as input), amount, six blanks, text; no company code, tax jurisdiction, assignment or cost center. The on-screen table still shows Debit/Credit, debit lines first.

## 2. JE sign convention – PARTLY CONFIRMED (2026-10-11)

Owner: SAP accepts debit or credit on any row; owner prefers **debits first**, which is also the usual convention. Current behavior (debit row first) stays. Still unverified against real SAP: deposit and difference JEs.

**FX Loss / Gain entries (#252, 2026-11-10)**: drafted like difference entries – amount = bank minus SAP, debit row first (bank paid more = FX Loss debit / posting GL credit; paid less = gain, flipped), no tax jurisdiction, Assignment required, Cost Center / WBS optional. Unverified against real SAP: record here after the first one is posted.

**Split JEs (#259, 2026-11-10)**: a JE with several offset lines pastes one row per offset line (each with its own GL, text, assignment, cost center / WBS and tax jurisdiction by its own GL) and one bank / outstanding row with the full amount; debits first (withdrawal: all offsets as debits, then the bank credit; deposit: bank debit, then the offsets as credits). Unverified against real SAP: record here after the first split entry is posted.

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

- **`xlsx` (SheetJS) security warning – DONE (v9.8):** switched from the abandoned npm `xlsx` 0.18.5 to SheetJS's own 0.20.3 (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`).
- **Not built:** saving a multi-line JE as a rule (a rule stays single-line, #259); batch payment file import; a Windows .exe wrapper (Tauri was discussed); importing bank screenshots with offline OCR.
- **Company 1280 (Puerto Rico)** has bank exports (BAI CSV) but no historical rec workbook, so replay doesn't cover its matching.
- **Replay misses** to look at someday: 4 wrong medium-confidence suggestions (two identical 401k amounts on the same day swapped, a Rippling tax line, an Unum line) and 10 lines with no suggestion. 3 of those have no accountant match either; of the other 7, six are 9/29–9/30 lines and one is a treasury transfer. Run `npm test` to list them.
