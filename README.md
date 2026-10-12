# Bank Reconciliation

**To use the app:** build it (below) and open `bankrec/dist/index.html` in a browser. It is a single self-contained file, so it can also be shared on its own.

A month-end bank reconciliation tool for SAP users. Import bank exports and SAP GL line items, match them, make journal entries and payments, clear, tie out, and export the rec workbook. It runs entirely in your browser: no server, no network calls, and your data stays on your computer (saved in the browser, with downloadable backups).

## What it does

1. **Import** bank exports (Santander, RBC, BAI) and SAP GL line items.
2. **Reconcile**: go down the list, assign owners, accept suggested matches, or flag items for a journal entry or payment.
3. **Journal Entries**: fill in the coding, copy the entry for SAP, record the posted document number.
4. **Payments**: copy-ready outgoing and incoming payment details.
5. **Clearing** and **Tie-out**: clearing entries by posting date, then prove bank and SAP agree.
6. **Export** the reconciliation workbook to Excel.

Also: coding rules that remember how you coded things, undo/redo history, light and dark themes, and backups you can save and restore.

## Using it

Open the link above. To try it with sample data, use the sample files described in `bankrec/testdata/deliver/sample/TRY-ME.txt` (masked test data lives in `bankrec/testdata/`; keep this repo private).

## Development

The app lives in `bankrec/` (Vite + React + TypeScript) and builds to a single HTML file.

```
cd bankrec
npm ci
npm run dev      # local dev server
npm run build    # typecheck + build to dist/index.html
```

There is no hosted site; the built `dist/index.html` is the deliverable.

More detail: `bankrec/HANDOFF.md` (features and workflow), `bankrec/OPEN-ITEMS.md` (unconfirmed items), `CLAUDE.md` (project notes).
