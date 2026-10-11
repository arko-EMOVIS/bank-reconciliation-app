# Bank Reconciliation

Single-page app in `bankrec/` (Vite + React 19 + TypeScript), built to one self-contained HTML file via vite-plugin-singlefile.

## Commands (run from `bankrec/`)
- `npm ci` – install
- `npm run dev` – dev server
- `npm run build` – typecheck (`tsc --noEmit`) + build to `dist/index.html`

## Layout
- `src/core/` – pure logic (matching, rules, importers, JE generation, tie-out, clearing, migrations). Keep UI out of here.
- `src/*.tsx` – screens/components; `store.ts` – app state; `history.ts` – undo.
- `scripts/` – ad-hoc check/screenshot scripts from earlier development. `npm test` (`scripts/replay.ts`) reads real bank files from a local uploads dir that is not in the repo, so it fails here until pointed at sample data.

## Notes
- `dist/` is not committed; rebuild it.
- Develop on the branch assigned to the session. Open PRs when the owner asks.
- Working style: the owner acts as product manager (describes features/changes), Claude does all implementation, build checks, commits and pushes, and reports what was done without being prompted. Avoid asking them to run commands.

## More context
- `docs/HANDOFF.md` – full feature/workflow history from the original chat build (read this before changing behavior).
- `bankrec/samples/` – sample bank + SAP GL exports for company 1279 (Sep 2026) and the expected rec workbook; see `TRY-ME.txt`.
- `.github/workflows/pages.yml` – builds and publishes the app to GitHub Pages on push to `main`.
