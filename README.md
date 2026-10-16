# Bank Reconciliation

**To use the app:** build it (below) and open `bankrec/dist/index.html` in a browser. It is a single self-contained file, so it can also be shared on its own. The owner reviews the latest build as a private Claude artifact (see `CLAUDE.md` → Delivery); there is no public site.

A month-end bank reconciliation tool for SAP users. Import bank exports and SAP GL line items, match them, make journal entries and payments, clear, tie out, and export the rec workbook. It runs entirely in your browser: no server, no network calls, and your data stays on your computer (saved in the browser, with downloadable backups).

## What it does

1. **Import** bank exports (Santander, RBC, BAI) and SAP GL line items.
2. **Transactions**: go down the list, assign owners, accept suggested matches, or flag items for a journal entry or payment.
3. **Journal Entries**: fill in the coding, copy the entry for SAP, record the posted document number.
4. **Payments**: copy-ready outgoing and incoming payment details.
5. **Clearing**: clearing entries by posting date (companies that clear through an outstanding account).
6. **Month End**: enter the bank and SAP balances and prove they agree (tie-out).
7. **Export** the reconciliation workbook to Excel.

The **General Ledger** screen lists the imported SAP line items, and the **Dashboard** shows each company's status for the month.

Also: coding rules that remember how you coded things, undo/redo history (Ctrl+Z / Ctrl+Y), light and dark themes, and backups you can save and restore. The Backup button counts how many things have changed since your last backup and lists them. It reminds you at 20 changes and asks for a backup at 50 (both adjustable in Settings).

## Using it

Build and open `bankrec/dist/index.html`. To try it with sample data, use the sample files described in `bankrec/testdata/deliver/sample/TRY-ME.txt` (masked test data lives in `bankrec/testdata/`; keep this repo private).

## Development

The app lives in `bankrec/` (Vite + React + TypeScript) and builds to a single HTML file.

```
cd bankrec
npm ci
npm run dev      # local dev server
npm run build    # typecheck + build to dist/index.html
npm run check:data   # data checks (replay against past recs, JE/import/backup-counter checks)
npm run check:ui     # browser checks (needs dist/ built and Chrome/Chromium)
```

There is no hosted site; the built `dist/index.html` is the deliverable. GitHub Actions runs the build and all checks on every PR (`.github/workflows/checks.yml`).

More detail: `bankrec/NOTES.md` (how it works), `bankrec/CHANGELOG.md` (version history), `bankrec/OPEN-ITEMS.md` (unconfirmed items), `CLAUDE.md` (project notes).
