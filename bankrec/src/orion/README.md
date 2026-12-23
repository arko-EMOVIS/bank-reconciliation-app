# Orion (vendored)

Orion 2.2.1, the owner's design system (repo `4RK0S4H4/Orion`, release commit `997d67a`; also recorded in `bankrec/orion.json`).

**Never edit these files; regenerate them** from the Orion repo:

| File | From |
|---|---|
| `orion.core.min.css` | `skill/orion/assets/orion.core.min.css` (tokens, base, components, glass, motion in `@layer s4.*`) |
| `orion.data.min.css` | `skill/orion/assets/orion.data.min.css` (the data pack: data table, `.s4-table-sort`, folding columns; added v9.31) |
| `orion.copy.min.css` | `skill/orion/assets/orion.copy.min.css` (the copy pack: copy boxes, copy cells; added v10) |
| `inter-app.woff2` | `skill/orion/assets/inter-variable.woff2` **renamed** (Orion core's `@font-face` names `inter-app.woff2`, its Latin subset, but the subset lacks the ss01/cv09 digit forms the app uses, so the full variable font is kept under that name; `Inter-LICENSE.txt` is its SIL OFL licence) |
| `brand.css` | `node <Orion>/skill/orion/scripts/brand.mjs --seed '#ce0057' --out src/orion/brand.css` (the Emovis accent; variant auto, neutral surfaces) |

`src/main.tsx` imports `orion.core.min.css`, then `orion.data.min.css`, then `orion.copy.min.css`, then `brand.css`, then `../styles.css`. Orion lives in cascade layers, so the
app's own unlayered rules in `styles.css` always win; the app maps its own token names onto Orion's tokens at the top of
`styles.css`. `orion.js` is not loaded (React owns the DOM): the brand file keys on `:root` and `data-theme`, so it works
without it.

**Brand dials (v9.26, owner 2026-12-08):** `data-gray="cool" data-corners="firm" data-density="compact"` are written on
`<html>` in `index.html` (Orion's CSS answers to those attributes; without `orion.js` they are not set through `S4.theme`).
`brand.css` does not change for them: `brand.mjs` has no gray, corners or density option and writes only the accent roles,
so it is regenerated only when the brand color changes or Orion is updated (command above).

**v9.31: `data-gray` removed** (Orion #17): `data-gray="cool"` tinted dark mode blue; `<html>` now carries only
`data-corners="firm" data-density="compact"`, so the grays are Orion's neutral ones in both modes.

**v10 (Orion 1.3.0):** `<html>` carries `data-corners="firm" data-density="compact" data-page="soft"`; `index.html` has `<meta name="orion" content="1.3.0">`.

**v10.1 (Orion 2.2.1):** updated with `node <Orion>/skill/orion/scripts/upgrade.mjs . --write`. The upgrade puts Orion's own `inter-app.woff2`
(the subset) back every time: copy `inter-variable.woff2` over it again afterwards. Since 2.0 the sliding highlights carry copies of their
labels, which `useInk` / `useNavPill` in `src/ui.tsx` make (`orion.js` is not loaded). The extras pack is not needed (none of its parts are used).
