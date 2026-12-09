# Orion (vendored)

Orion 1.2.0, the owner's design system (repo `4RK0S4H4/Orion`, source commit `85311c7`).

**Never edit these files; regenerate them** from the Orion repo:

| File | From |
|---|---|
| `orion.core.min.css` | `skill/orion/assets/orion.core.min.css` (tokens, base, components, glass, motion in `@layer s4.*`) |
| `orion.data.min.css` | `skill/orion/assets/orion.data.min.css` (the data pack: data table, `.s4-table-sort`, folding columns; added v9.31) |
| `inter-variable.woff2` | `skill/orion/assets/inter-variable.woff2` (Inter variable, weights 100–900; `Inter-LICENSE.txt` is its SIL OFL licence) |
| `brand.css` | `node <Orion>/skill/orion/scripts/brand.mjs --seed '#ce0057' --out src/orion/brand.css` (the Emovis accent; variant auto, neutral surfaces) |

`src/main.tsx` imports `orion.core.min.css`, then `orion.data.min.css`, then `brand.css`, then `../styles.css`. Orion lives in cascade layers, so the
app's own unlayered rules in `styles.css` always win; the app maps its own token names onto Orion's tokens at the top of
`styles.css`. `orion.js` is not loaded (React owns the DOM): the brand file keys on `:root` and `data-theme`, so it works
without it.

**Brand dials (v9.26, owner 2026-12-08):** `data-gray="cool" data-corners="firm" data-density="compact"` are written on
`<html>` in `index.html` (Orion's CSS answers to those attributes; without `orion.js` they are not set through `S4.theme`).
`brand.css` does not change for them: `brand.mjs` has no gray, corners or density option and writes only the accent roles,
so it is regenerated only when the brand color changes or Orion is updated (command above).

**v9.31: `data-gray` removed** (Orion #17): `data-gray="cool"` tinted dark mode blue; `<html>` now carries only
`data-corners="firm" data-density="compact"`, so the grays are Orion's neutral ones in both modes.
