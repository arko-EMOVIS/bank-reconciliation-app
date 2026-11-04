# Bank Reconciliation

Single-page app in `bankrec/` (Vite + React 19 + TypeScript), built to one self-contained HTML file via vite-plugin-singlefile.

## Commands (run from `bankrec/`)
- `npm ci` – install
- `npm run dev` – dev server
- `npm run build` – typecheck (`tsc --noEmit`) + build to `dist/index.html`

## Layout
- `src/core/` – pure logic (matching, rules, importers, JE generation, tie-out, clearing, migrations). Keep UI out of here.
- `src/*.tsx` – screens/components; `store.ts` – app state; `history.ts` – undo.
- `desktop/` – Windows app (Electron wrapper, own package.json; `npm run desktop:check`, CI jobs `desktop-check` + `windows-installer`; see NOTES.md → Windows app).
- `scripts/` – data checks (`npm run check:data`, incl. `npm test` = replay) and browser checks (`npm run check:ui`; need `dist/` built). Paths come from `scripts/paths.mjs`.
- `bankrec/testdata/` **is committed** (masked copies of real company financial data; the owner approved this on 2026-10-12 because the repo is private). **The repo must stay private, permanently**: the data is in the git history, so deleting `testdata/` later would not remove it. To publish the code, make a fresh repo without this history. Everything the checks need is already here (see `testdata/README.md`); do not ask the owner to upload anything. `scripts/paths.mjs` finds the cloud sandbox's Chromium automatically. `seed.mjs` rewrites `testdata/deliver/BankRec-data.json`; don't commit that churn unless data really changed.

## Notes
- `dist/` is not committed; rebuild it.
- CI: `.github/workflows/checks.yml` runs `npm run build`, `check:data` and `check:ui` on every PR and push to `main` (GitHub Actions, not Claude usage). Open a PR, let CI go green, then merge; if CI fails, fix it before merging. Locally, run `build` + `check:data`; leave the full browser suite to CI unless you are debugging UI.
- Labels are Title Case (rule in `bankrec/NOTES.md` → Styling rules). Any change to app labels or wording must also be made in the Excel export (`src/exporters.ts`) and in the `scripts/` checks that look that text up.
- Cloud sessions run `npm ci` automatically at start (`.claude/settings.json` SessionStart hook).
- Develop on the branch assigned to the session (or a new `claude/…` branch). Merge to `main` through a PR so CI runs on it.
- Working style: the owner acts as product manager (describes features/changes), Claude does all implementation, build checks, commits and pushes, and reports what was done without being prompted. Avoid asking them to run commands. The repo is private and there is no hosted site (GitHub Pages is disabled). Claude artifacts can no longer be published (see "Delivery" below), so there is no live review link. After a merge, report what changed and, where it helps, send screenshots of the changed screens. The owner mostly reviews on a phone, where a downloaded HTML file shows only a blank gradient (iOS preview doesn't run JavaScript), so screenshots always go with it. Merge small verified changes to `main` yourself.

## Backlog (usage-conscious workflow)
- The owner is on a Pro plan and wants to batch work. Requests and bugs are logged as **GitHub issues** (labels `bug` / `enhancement`) and are NOT implemented until the owner says to ("go", "do the batch", or similar).
- When the owner describes a change while in "log only" mode: create an issue (one per request), reply with the issue links, and stop. Do not build, test or screenshot.
- Issue images matter (they show which screen/spot is meant). Images attached to issues in this private repo can't be downloaded from a cloud session (403). Before building, check every issue for images; if any can't be opened, stop and tell the owner which issues are affected and ask them to paste the images into the chat. Don't build image-dependent issues from the text alone.
- When told to go: list open issues, implement them together in one branch/PR, run the checks once, wait for CI to pass, merge, close the issues, and report what changed (with screenshots of changed screens where useful).
- Keep replies short; avoid re-reading large files or running the full browser suite unless code changed.

## More context
- Read `bankrec/NOTES.md` (how the app works now, expected check results) before changing behavior. `bankrec/CHANGELOG.md` has the per-version detail (search it for a feature; don't read it whole). Add a short entry there for each batch, and update `NOTES.md` when current behaviour changes.
- `bankrec/OPEN-ITEMS.md` – unconfirmed SAP paste format, JE sign convention, date formats; ask the owner before changing those.
- There is no deploy workflow; see "Delivery" below.

## Delivery
- **Design demos, colour samples, mockups and previews go on the S4 Glass GitHub Pages site, not Claude artifacts**: add the page to the public repo `4RK0S4H4/s4-glass` (under `demo/samples/`, linked from its site), merge it there, and send the owner the link (https://4rk0s4h4.github.io/s4-glass/…). That site is public, so such pages use **fictional data only** – no company names or codes, GL accounts, bank names, people or vendors from this app. The design-language reference (rules, components, demos) is at https://4rk0s4h4.github.io/s4-glass/. This repo itself is never published (no GitHub Pages here).
- **Claude artifacts can't be published any more** (org settings, since 2026-10-23): sessions have no Artifact publish tool. Don't try to republish or promise an updated link; the old link https://claude.ai/artifact/ENNutahrqVAvHovd1wK2bY is frozen at v9.9. Merged `main` is the delivery: report the changes and send screenshots (PNG, e.g. 1280×800 and 390×844) of changed screens with the file-sending tool. **After every batch (owner's request, 2026-11-03), give the owner the built app**: CI uploads `bankrec/dist/index.html` as the artifact `BankRec-<commit sha>` on every run (`.github/workflows/checks.yml`, kept 14 days). Once the batch's PR is merged, send the owner the link to the merge commit's Checks run on `main` (Actions → run → Artifacts) and also send `dist/index.html` with the file-sending tool. The same run holds the Windows installer as artifact `BankRec-Setup-<commit sha>` (job `windows-installer`, `BankRec-Setup-<version>.exe`; bump `bankrec/package.json` version each batch) – link it too (desktop browsers only; on a phone it shows a blank page, so screenshots still go with it).
- If publishing is ever re-enabled, the old procedure was: `npm run build` in `bankrec/`, copy `dist/index.html` to the scratchpad replacing any raw U+FFFD with the `\ufffd` escape (the bundled libs contain 9 raw ones inside JS template strings and the publisher rejects them), then call Artifact publish with `url` set to the link above, that scratchpad file, and `capabilities: {downloads: true}` (needed so Backup/Export work in the viewer; the app saves through `src/saveFile.ts`). Don't republish `dist/` directly.
