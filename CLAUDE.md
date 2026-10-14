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
- `bankrec/testdata/` **is committed** (masked copies of real company financial data; the owner approved this on 2026-10-12 because the repo is private). **The repo must stay private** – if it is ever public, remove `testdata/` from it first. Everything the checks need is already here (see `testdata/README.md`); do not ask the owner to upload anything. In the cloud sandbox set `CHROME_PATH=/opt/pw-browsers/chromium-1194/chrome-linux/chrome` for `npm run check:ui`. `seed.mjs` rewrites `testdata/deliver/BankRec-data.json`; don't commit that churn unless data really changed.

## Notes
- `dist/` is not committed; rebuild it.
- Develop on the branch assigned to the session. Open PRs when the owner asks.
- Working style: the owner acts as product manager (describes features/changes), Claude does all implementation, build checks, commits and pushes, and reports what was done without being prompted. Avoid asking them to run commands. The repo is private and there is no hosted site (GitHub Pages is disabled). After every change that is merged, rebuild and republish the Claude artifact (see "Delivery" below) and give them its link. Do not send the .html file unless asked: the owner mostly reviews on a phone, where a downloaded HTML file shows only a blank gradient (iOS preview doesn't run JavaScript). Merge small verified changes to `main` yourself.

## Backlog (usage-conscious workflow)
- The owner is on a Pro plan and wants to batch work. Requests and bugs are logged as **GitHub issues** (labels `bug` / `enhancement`) and are NOT implemented until the owner says to ("go", "do the batch", or similar).
- When the owner describes a change while in "log only" mode: create an issue (one per request), reply with the issue links, and stop. Do not build, test or screenshot.
- When told to go: list open issues, implement them together in one branch/PR, run the checks once, merge, close the issues, republish the artifact, and give the link.
- Keep replies short; avoid re-reading large files or running the full browser suite unless code changed.

## More context
- Read `bankrec/HANDOFF.md` before changing behavior.
- `bankrec/HANDOFF.md` (latest, v8.1) and `bankrec/OPEN-ITEMS.md` – unconfirmed SAP paste format, JE sign convention, date formats; ask the owner before changing those. `docs/HANDOFF-v6.md` is the older copy.
- There is no deploy workflow; delivery is the artifact below.

## Delivery (Claude artifact)
- Live review link (private, owner-only): https://claude.ai/artifact/CMAv2MGsJkZudZvcnW9CLF
- To update: `npm run build` in `bankrec/`, copy `dist/index.html` to the scratchpad replacing any raw U+FFFD with the `\ufffd` escape (the bundled libs contain 9 raw ones inside JS template strings and the publisher rejects them), then call Artifact publish with `url` set to the link above and that scratchpad file. Don't republish `dist/` directly.
- Known gap: the artifact viewer blocks plain download links, so backup/export-workbook buttons need the `downloads` capability (`window.claude.downloads.save`) to work there. Not done yet; logged as a to-do for the next batch.
