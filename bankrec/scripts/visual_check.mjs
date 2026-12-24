import { APP_URL, P_OUT, ensure, launchOpts } from './paths.mjs';
import { THEMES, openApp, importSample, someState, nav, dumpStyles } from './qa_grid.mjs';
// #122 – visual guards, on every main screen:
//  1. theme parity: dark-auto = dark-toggle and light-auto = light-toggle (OS dark, app set to Light) – every computed colour/border/shadow/font
//     of every element must match exactly, and the screenshots must match up to the GPU's anti-aliasing noise (1920x1080)
//  2. contrast: every visible piece of text meets WCAG AA against what is actually painted behind it (light and dark, 1920x1080)
//  3. overflow: no sideways page scroll, no container scrolling sideways, no text clipped without an ellipsis (1920x1080, 2560x1440, 1366x768, phone)
//  4. no glass shine (#191): no visible element or ::before/::after has a white inset box-shadow, except key hints (kbd)
// Env: SIZES, SCREENS (regex), VERBOSE=1
import { chromium } from 'playwright-core';
void APP_URL;

const SIZES = (process.env.SIZES || '1920x1080,2560x1440,1366x768,1280x800,390x844').split(',').map(x => x.split('x').map(Number));
const ONLY = process.env.SCREENS ? new RegExp(process.env.SCREENS) : null;
const b = await chromium.launch(launchOpts());
let fail = 0; const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };

/** The screens to visit, in order; each step leaves the app on that screen. */
const TOUR = [
  ['dashboard', p => nav(p, 'Dashboard')],
  ['tx-match', async p => { await nav(p, 'Transactions'); await p.locator('tr.r', { hasText: 'HONDA' }).first().locator('.desc').click(); }],
  ['tx-je', p => p.locator('.ptabs .ptab', { hasText: /^Journal Entry/ }).click()],
  ['tx-pay', p => p.locator('.ptabs .ptab', { hasText: /^Payment/ }).click()],
  ['tx-other', p => p.locator('.ptabs .ptab', { hasText: /^Other/ }).click()],
  ['gl', async p => { await p.keyboard.press('Escape'); await nav(p, 'General Ledger'); }],
  ['jes', async p => { await nav(p, 'Journal Entries'); await p.locator('tbody tr.r').first().locator('.desc').click(); }],
  ['payments', p => nav(p, 'Payments')],
  ['clearing', p => nav(p, 'Clearing')],
  ['tieout', p => nav(p, 'Month End')],
  ['rules', p => nav(p, 'Rules')],
  ['rule-editor', p => p.getByRole('button', { name: /New Rule/ }).click()],
  ['settings', async p => { await p.keyboard.press('Escape'); await nav(p, 'Settings'); }],
  ['delete-dialog', p => p.getByRole('button', { name: 'Delete All Data' }).click()],
  ['backup-menu', async p => { await p.getByRole('button', { name: 'Cancel' }).click(); await p.getByRole('button', { name: /^Backup/ }).click(); }],
  ['import-dialog', async p => { await p.keyboard.press('Escape'); await p.getByRole('button', { name: /^Import/ }).first().click(); }],
  ['history-menu', async p => { await p.keyboard.press('Escape'); await p.locator('.undobar .hist').click(); }],
];
const settle = async p => { await p.mouse.move(2, 2); await p.waitForTimeout(250); await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); };

/** Overflow / clipping on the current screen. */
const overflow = p => p.evaluate(() => {
  const out = [];
  const de = document.documentElement; if (de.scrollWidth > de.clientWidth + 1) out.push(`page scrolls sideways (${de.scrollWidth}/${de.clientWidth})`);
  for (const el of document.querySelectorAll('.tbl-wrap, .content, .panel, .card, .sect, .main, .modal .body, .menu, .topbar, .filters, .nav'))
    if (el.offsetParent !== null && el.scrollWidth > el.clientWidth + 2 && !['visible', 'hidden', 'clip'].includes(getComputedStyle(el).overflowX) && !el.closest('.je-prev-wrap'))
      out.push(`${el.className.split(' ')[0]} scrolls sideways ${el.scrollWidth}/${el.clientWidth}`);
  // text cut off without an ellipsis (an ellipsis is fine: those carry a tooltip or the full text elsewhere)
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent || el.closest('svg, .sel-list, [aria-hidden=true]')) continue;
    const cs = getComputedStyle(el); if (!['hidden', 'clip'].includes(cs.overflowX) || cs.textOverflow === 'ellipsis') continue;
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (own && el.scrollWidth > el.clientWidth + 1) out.push(`text clipped: "${el.textContent.trim().slice(0, 40)}" (${el.className || el.tagName})`);
  }
  return [...new Set(out)];
});

/** White inset box-shadows ("glass shine") on visible elements and their pseudo-elements; key hints (kbd) keep theirs on purpose. */
const shine = p => p.evaluate(() => {
  const out = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('kbd, svg') || !el.getClientRects().length) continue;
    for (const pseudo of [null, '::before', '::after']) {
      const bs = getComputedStyle(el, pseudo).boxShadow; if (!bs || bs === 'none') continue;
      for (const part of bs.split(/,(?![^(]*\))/)) if (/\binset\b/.test(part) && /rgba?\(\s*255,\s*255,\s*255\b/.test(part))
        out.add(`${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''}${pseudo || ''}: ${part.trim()}`);
    }
  }
  return [...out];
});

/** WCAG contrast of every visible text node against the pixels behind it (a second screenshot with all text made transparent). */
async function contrast(p) {
  const hide = await p.addStyleTag({ content: '*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; text-decoration-color: transparent !important; } ::placeholder { color: transparent !important; }' });
  await p.waitForTimeout(60);
  const bg = (await p.screenshot()).toString('base64');
  await hide.evaluate(n => n.remove()); await p.waitForTimeout(60);
  return p.evaluate(async b64 => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data; const sc = img.width / innerWidth;
    const lum = ([r, gg, bb]) => { const f = c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(gg) + .0722 * f(bb); };
    const ratio = (a, c) => { const [x, y] = [lum(a), lum(c)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
    const parse = s => { const m = s.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
    const EXEMPT = ':disabled, [aria-disabled="true"], .todo.zero, .gl-row.other, .hm-redo, .je-opt:not(.has):not(:focus-within), .co-card.st-none, .toast, .desc-tip, .sel-list, input, textarea, select, option';
    // Orion 2.3's highlight is a stack of clipping squares: what is seen is where they overlap (scripts/highlight.mjs)
    const seenBox = i => { const w = i.matches('.s4-win') ? i : i.querySelector('.s4-win'), r = [w, ...w.querySelectorAll('s4-w1, s4-w2, s4-w3')].map(x => x.getBoundingClientRect());
      const left = Math.max(...r.map(q => q.left)), top = Math.max(...r.map(q => q.top)), right = Math.min(...r.map(q => q.right)), bottom = Math.min(...r.map(q => q.bottom)); return { left, top, right, bottom, width: right - left, height: bottom - top }; };
    const out = []; const seen = new Set();
    for (const i of document.querySelectorAll('.s4-nav-pill, .s4-button-group-ink:not([hidden]) > :last-child')) {   // a highlight always carries its label
      const q = seenBox(i); if (!q.width || !q.height) continue;
      const cur = i.closest('.s4-button-group, .s4-nav-rail-items').querySelector(':scope > :is([aria-current="page"], [aria-pressed="true"])');
      if (cur && ![...i.querySelector('s4-w4').children].some(c => { const r = c.getBoundingClientRect(); return Math.abs(r.left - q.left) < 1.5 && Math.abs(r.top - q.top) < 1.5 && c.textContent === cur.textContent; })) out.push(`the highlight on "${cur.textContent}" does not carry its label`);
    }
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement; if (!el || el.closest(EXEMPT) || el.closest('svg')) continue;
      const cs = getComputedStyle(el); if (cs.visibility !== 'visible') continue;
      let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity; if (op < .05) continue;
      const r = document.createRange(); r.selectNodeContents(n); const rect = [...r.getClientRects()].find(q => q.width > 2 && q.height > 4); if (!rect) continue;
      if (rect.right < 0 || rect.bottom < 0 || rect.left > innerWidth || rect.top > innerHeight) continue;
      // the clip of scrolling ancestors: skip text scrolled out of view
      let hidden = false; for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if (s.overflow !== 'visible') { const q = e.getBoundingClientRect(); if (rect.bottom <= q.top + 1 || rect.top >= q.bottom - 1 || rect.right <= q.left + 1 || rect.left >= q.right - 1) { hidden = true; break; } } } if (hidden) continue;
      // only text that is on top (not covered by a dialog's backdrop or a menu)
      const top = document.elementFromPoint(Math.min(innerWidth - 1, rect.left + rect.width / 2), Math.min(innerHeight - 1, rect.top + rect.height / 2));
      // Orion 2 (0112 / 0114): the selected label people see is the copy in the sliding highlight, over the real one – measure the copy that lies on
      // the highlight (the front one), not the real label under it nor the copies the highlight clips away
      const ink = el.closest('.s4-nav-pill, .s4-button-group-ink > :last-child');
      if (el.closest('.s4-button-group-ink > :first-child')) continue;
      if (ink) { const q = seenBox(ink), mx = rect.left + rect.width / 2, my = rect.top + rect.height / 2;
        if (mx < q.left || mx > q.right || my < q.top || my > q.bottom || !top || !top.closest('.s4-nav-rail-items, .s4-button-group')) continue;
      } else if (!top || !(el.contains(top) || top.contains(el)) || el.closest('.s4-nav-rail-items:has(> .s4-nav-pill) > [aria-current="page"], [data-s4-ink] > [aria-pressed="true"]')) continue;
      // background = most common colour in the text's box with the text hidden
      const counts = new Map();
      for (let yy = 0; yy < 5; yy++) for (let xx = 0; xx < 9; xx++) {
        const X = Math.round((rect.left + (xx + .5) * rect.width / 9) * sc), Y = Math.round((rect.top + (yy + .5) * rect.height / 5) * sc);
        if (X < 0 || Y < 0 || X >= img.width || Y >= img.height) continue;
        const i = (Y * img.width + X) * 4; const k = `${px[i] >> 2},${px[i + 1] >> 2},${px[i + 2] >> 2}`; const c = counts.get(k) || { n: 0, rgb: [px[i], px[i + 1], px[i + 2]] }; c.n++; counts.set(k, c);
      }
      const bgc = [...counts.values()].sort((a, c) => c.n - a.n)[0]?.rgb; if (!bgc) continue;
      const [fr, fg, fb, fa] = parse(cs.color); const a = fa * op;
      const fgc = [fr * a + bgc[0] * (1 - a), fg * a + bgc[1] * (1 - a), fb * a + bgc[2] * (1 - a)];
      const size = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 700; const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
      const cr = ratio(fgc, bgc);
      if (cr < need) {
        const who = (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : el.tagName.toLowerCase());
        const key = who + cs.color + bgc.join();
        if (!seen.has(key)) { seen.add(key); out.push(`${cr.toFixed(2)}:1 (needs ${need}) "${n.textContent.trim().slice(0, 30)}" ${who} – ${cs.color}${op < 1 ? ` @${op.toFixed(2)}` : ''} on rgb(${bgc.join(',')})`); }
      }
    }
    return out;
  }, bg);
}

for (const [W, H] of SIZES) {
  const phone = W < 760;
  const themes = W === 1920 ? Object.keys(THEMES) : ['light-auto', 'dark-auto'];
  const shots = {};
  for (const th of themes) {
    const [os, pref] = THEMES[th];
    const { c, p, errs } = await openApp(b, { W, H, os, pref });
    const at = async name => {
      await settle(p);
      const o = await overflow(p); if (o.length) ok(false, `${W}x${H} ${th} ${name}: ${o.join(' | ')}`);
      const sh = await shine(p); if (sh.length) ok(false, `${W}x${H} ${th} ${name}: white inset shadow (glass shine) – ${sh.join(' | ')}`);
      if (W === 1920) {
        (shots[name] ??= {})[th] = { png: await p.screenshot({ mask: [p.locator('[aria-label="Theme"]')] }), css: await p.evaluate(dumpStyles, null) }; // the Theme setting itself reads differently
        if (th.endsWith('-auto')) { const cr = await contrast(p); if (cr.length) ok(false, `contrast ${th} ${name}:\n      ` + cr.join('\n      ')); }
      }
    };
    if (!ONLY || ONLY.test('welcome')) await at('welcome');
    await importSample(p);
    if (!phone) await someState(p);
    for (const [name, go] of phone ? [['dashboard', async () => {}]] : TOUR) { await go(p); if (!ONLY || ONLY.test(name)) await at(name); }
    if (errs.length) ok(false, `${W}x${H} ${th}: console errors ${errs.join(' | ')}`);
    await c.close();
  }
  if (W === 1920) {
    const pg = await b.newPage();
    const GEOM = /^(width|height|top|left|margin-|padding-)/; // the Theme drop-down's own text changes widths on Settings; parity is about looks
    for (const [name, s] of Object.entries(shots)) for (const [x, y] of [['dark-auto', 'dark-toggle'], ['light-auto', 'light-toggle']]) {
      if (!s[x] || !s[y]) continue;
      const d = [];
      for (const [k, v] of Object.entries(s[x].css)) { const w = s[y].css[k]; if (!w) continue; for (const prop in v) if (!GEOM.test(prop) && v[prop] !== w[prop]) d.push(`${k.split('>').slice(-2).join('>')} ${prop}: ${v[prop]} ≠ ${w[prop]}`); }
      // pixels: screens drawn over Settings show the Theme setting's own (different) text through the blur, so they are compared by styles only
      const px = /settings|dialog|menu|editor/.test(name) ? 0 : await pg.evaluate(async ([a, c]) => {
        const load = async q => { const i = new Image(); i.src = 'data:image/png;base64,' + q; await i.decode(); const cv = document.createElement('canvas'); cv.width = i.width; cv.height = i.height; const g = cv.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
        const [da, db] = await Promise.all([load(a), load(c)]); let k = 0;
        for (let i = 0; i < da.length; i += 4) if (Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])) > 24) k++;
        return k;
      }, [s[x].png.toString('base64'), s[y].png.toString('base64')]);
      const bad = d.length > 0 || px > 150; // ~150 px of anti-aliasing noise is normal between two runs of the very same screen
      if (bad && process.env.SAVE) { const fs = await import('node:fs'); const dd = ensure(P_OUT + 'parity/'); fs.writeFileSync(`${dd}${name}-${x}.png`, s[x].png); fs.writeFileSync(`${dd}${name}-${y}.png`, s[y].png); }
      if (bad || process.env.VERBOSE) ok(!bad, `parity ${name}: ${x} = ${y}` + (px ? ` (${px} px differ)` : '') + (d.length ? `\n      ${[...new Set(d)].slice(0, 12).join('\n      ')}` : ''));
    }
    await pg.close();
    if (!fail) ok(true, `1920x1080: theme parity (dark-auto = dark-toggle, light-auto = light-toggle) and WCAG AA contrast on ${Object.keys(shots).length} screens`);
  }
  console.log(`  ${W}x${H} checked`);
}
await b.close();
console.log(fail ? `${fail} visual check(s) FAILED` : 'visual checks passed');
process.exitCode = fail ? 1 : 0;
