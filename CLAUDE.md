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
- Working style: the owner acts as product manager (describes features/changes), Claude does all implementation, build checks, commits and pushes, and reports what was done without being prompted. Avoid asking them to run commands. The repo is private and there is no hosted site (GitHub Pages is disabled). After every change that is merged, run `npm run build` in `bankrec/` and send them the built `bankrec/dist/index.html` (via SendUserFile, `display: attach`) so they can open it locally and review it quickly. Never give a github.io link. Merge small verified changes to `main` yourself.

## Backlog (usage-conscious workflow)
- The owner is on a Pro plan and wants to batch work. Requests and bugs are logged as **GitHub issues** (labels `bug` / `enhancement`) and are NOT implemented until the owner says to ("go", "do the batch", or similar).
- When the owner describes a change while in "log only" mode: create an issue (one per request), reply with the issue links, and stop. Do not build, test or screenshot.
- When told to go: list open issues, implement them together in one branch/PR, run the checks once, merge, close the issues, build, and send the `index.html` file.
- Keep replies short; avoid re-reading large files or running the full browser suite unless code changed.

## More context
- Read `bankrec/HANDOFF.md` before changing behavior.
- `bankrec/HANDOFF.md` (latest, v8.1) and `bankrec/OPEN-ITEMS.md` – unconfirmed SAP paste format, JE sign convention, date formats; ask the owner before changing those. `docs/HANDOFF-v6.md` is the older copy.
- There is no deploy workflow; the deliverable is the built `dist/index.html`, sent to the owner after each merged change.
