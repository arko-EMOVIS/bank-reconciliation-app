# Bank Reconciliation

Single-page app in `bankrec/` (Vite + React 19 + TypeScript), built to one self-contained HTML file via vite-plugin-singlefile.

## Commands (run from `bankrec/`)
- `npm ci` – install
- `npm run dev` – dev server
- `npm run build` – typecheck (`tsc --noEmit`) + build to `dist/index.html`

## Layout
- `src/core/` – pure logic (matching, rules, importers, JE generation, tie-out, clearing, migrations). Keep UI out of here.
- `src/*.tsx` – screens/components; `store.ts` – app state; `history.ts` – undo.
- `scripts/` – data checks (`npm run check:data`, incl. `npm test` = replay) and browser checks (`npm run check:ui`; need `dist/` built). Paths come from `scripts/paths.mjs`.
- `bankrec/testdata/` is **git-ignored on purpose**: it is masked-but-real company financial data and this repo is public. It lives only on the owner's side; to run the checks, the owner must re-upload it (or set `BR_TESTDATA`). Never commit it.

## Notes
- `dist/` is not committed; rebuild it.
- Develop on the branch assigned to the session. Open PRs when the owner asks.
- Working style: the owner acts as product manager (describes features/changes), Claude does all implementation, build checks, commits and pushes, and reports what was done without being prompted. Avoid asking them to run commands. After every change that is merged, give them the live page link (https://4rk0s4h4.github.io/bank-reconciliation/) so they can review it quickly. Merge small verified changes to `main` yourself.

## More context
- Read `bankrec/HANDOFF.md` before changing behavior.
- `bankrec/HANDOFF.md` (latest, v8.1) and `bankrec/OPEN-ITEMS.md` – unconfirmed SAP paste format, JE sign convention, date formats; ask the owner before changing those. `docs/HANDOFF-v6.md` is the older copy.
- `.github/workflows/pages.yml` – builds and publishes the app to GitHub Pages on push to `main`.
