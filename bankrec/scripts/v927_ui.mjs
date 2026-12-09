import { APP_URL, P_DELIVER, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// v9.27 – Orion phase 3 (controls): the QA geometry findings it fixes, asserted at the owner's laptop size (1280x800).
// #2 Other menu inside the window and not clipped, its glass opaque enough · #4 copy boxes 8px from a table's edge · #14 big amounts line
// up with their labels · #15 an amount in a sentence sits like a word · #18 placeholders fit · #21 the date field is an Orion field ·
// #22 checkboxes are soft squares, radios round · #23 empty amounts are filled, never dashed · #26 the fold caret · #34 banner text flows
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const base = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
// scene: two payments and a Journal Entry on 1279, Sep 2026, so the Payments table has rows (Date in the first column)
const sep = base.bank.filter(b => b.entity === '1279' && b.date.startsWith('2026-09') && !b.sapIds?.length);
sep.slice(0, 2).forEach((t, i) => { t.payment = { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: 'Acme Supply ' + i, partyId: 'V100' + i }; });
const je = sep[2]; je.route = 'je'; je.coding = { gl: '62270000', text: 'Office Supplies Sep', costCenter: '1279100', assignment: 'SEP26' };
const json = JSON.stringify(base);
const b = await chromium.launch(launchOpts()); ensure(P_SCREENS);
const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL);
await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json);
await p.reload(); await p.waitForTimeout(900);
const go = async name => { await p.locator('.nav button.item', { hasText: name }).click(); await p.waitForTimeout(400); };
const co = async code => { await p.locator('.topbar .mainseg .fchip', { hasText: code }).first().click(); await p.waitForTimeout(350); };
// copy boxes at the start / end of a row: the box's edge stays >= 8px from the table's edge
const edges = () => p.evaluate(() => {
  const out = [];
  for (const t of document.querySelectorAll('table.t')) {
    if (!t.offsetParent) continue; const tr = t.getBoundingClientRect();
    for (const el of t.querySelectorAll('tbody tr > td:first-child > :is(.copycell:not(.block):not(.icon-only), .date-cc)')) out.push({ side: 'left', gap: el.getBoundingClientRect().left - tr.left, txt: el.textContent });
    for (const el of t.querySelectorAll('tbody tr > td.r:last-child :is(.copycell:not(.block):not(.icon-only), .amt)')) out.push({ side: 'right', gap: tr.right - el.getBoundingClientRect().right, txt: el.textContent });
  }
  return out;
});
const minGap = list => list.reduce((m, x) => Math.min(m, x.gap), Infinity);
// the placeholder's text width against the room inside its box
const phFits = sel => p.locator(sel).first().evaluate(el => {
  const cs = getComputedStyle(el), cv = document.createElement('canvas').getContext('2d'); cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return { w: Math.ceil(cv.measureText(el.placeholder).width), room: Math.floor(room), ph: el.placeholder };
});

console.log('#2 the Other menu');
await go('Transactions'); await co('1279');
await p.locator('tr.r').first().locator('.desc').click(); await p.waitForTimeout(300);
await p.locator('.ptab-other').click(); await p.waitForTimeout(350);
const m = await p.evaluate(() => {
  const el = document.querySelector('.ptab-menu'); const r = el.getBoundingClientRect();
  let clipped = false; for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (s.overflow !== 'visible' || s.overflowX !== 'visible') clipped = true; }
  // every item's first letter is drawn by the menu itself (not covered, not cut)
  const firsts = [...el.querySelectorAll('[role=menuitem] b')].map(x => { const q = x.getBoundingClientRect(); const hit = document.elementFromPoint(q.left + 2, q.top + q.height / 2); return !!hit && el.contains(hit); });
  const bg = getComputedStyle(el).backgroundColor; const a = /\/\s*([\d.]+)\)$/.exec(bg)?.[1] ?? /rgba\([^)]*,\s*([\d.]+)\)$/.exec(bg)?.[1] ?? '1';
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, W: innerWidth, H: innerHeight, inBody: el.parentElement === document.body, clipped, firsts, alpha: +a };
});
ok(m.left >= 8 && m.right <= m.W - 8 && m.top >= 0 && m.bottom <= m.H, `the menu is inside the window (${Math.round(m.left)}–${Math.round(m.right)} of ${m.W})`);
ok(m.inBody && !m.clipped, 'the menu is on document.body, so no pane clips it');
ok(m.firsts.length >= 3 && m.firsts.every(Boolean), `every item's first letter shows (${m.firsts.length} items)`);
ok(m.alpha >= .74, `the menu's glass is ${m.alpha} opaque (v9.31: Orion's own float glass, 75%), so the tiles don't read through`);
await p.locator('.ptab-menu').screenshot({ path: P_SCREENS + 'v927-other-menu.png' });
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
ok(await p.locator('.ptab-menu').count() === 0 && await p.evaluate(() => document.activeElement?.classList.contains('ptab-other')), 'Escape closes it and puts focus back on Other');

console.log('#14 big amounts line up with their labels');
const big = await p.evaluate(() => { const v = document.querySelector('.panel .bigamt .v').getBoundingClientRect(), d = document.querySelector('.panel .ph-desc').getBoundingClientRect(); return v.left - d.left; });
ok(Math.abs(big) <= 3, `detail pane: the amount's digits start ${big.toFixed(1)}px from the description's left edge`);

console.log('#18 placeholders fit at 1280');
for (const s of ['input[type=search].search', '.panel .gl-search', '.panel .ph-meta input[type=text]']) { const f = await phFits(s); ok(f.w <= f.room, `"${f.ph}": ${f.w}px of text in ${f.room}px`); }
const own = await p.evaluate(() => { const v = document.querySelector('.panel .ph-meta button.sel .sel-v'); return v ? [v.scrollWidth, v.clientWidth, v.textContent] : null; });
if (own) ok(own[0] <= own[1], `the Owner box shows "${own[2]}" whole (${own[0]}px in ${own[1]}px)`);

console.log('#27 tabular figures on numbers only');
const fv = await p.evaluate(() => [getComputedStyle(document.querySelector('.rec-tbl td.dcol .desc')).fontVariantNumeric, getComputedStyle(document.querySelector('.rec-tbl td.r')).fontVariantNumeric]);
ok(fv[0] === 'normal' && fv[1].includes('tabular-nums'), `descriptions use Inter's own figures (${fv[0]}), amount cells tabular ones (${fv[1]})`);

console.log('#22 checkboxes and radios');
const ck = await p.locator('tr.r .tick-col input[type=checkbox]').first().evaluate(e => ({ r: parseFloat(getComputedStyle(e).borderTopLeftRadius), w: e.offsetWidth, bw: getComputedStyle(e).borderTopWidth }));
ok(ck.r <= ck.w / 4 && ck.bw === '0px', `a checkbox is a filled soft square (corner ${ck.r}px on ${ck.w}px, no outline)`);

console.log('#4 copy boxes keep 8px from the table edge');
await go('General Ledger'); let e = await edges();
ok(e.filter(x => x.side === 'left').length > 0 && minGap(e) >= 8, `General Ledger: ${e.length} edge boxes, the closest ${minGap(e).toFixed(1)}px from the edge`);
const st = await p.evaluate(() => [...document.querySelectorAll('.stat')].slice(0, 3).map(s => s.querySelector('b .v').getBoundingClientRect().left - s.querySelector(':scope > span').getBoundingClientRect().left));
ok(st.length === 3 && st.every(x => Math.abs(x) <= 3), `#14 General Ledger stat cards: amounts ${st.map(x => x.toFixed(1)).join(', ')}px from their labels`);
await go('Payments'); await p.waitForTimeout(300); e = await edges();
ok(e.filter(x => x.side === 'left').length > 0 && minGap(e) >= 8, `Payments: ${e.length} edge boxes, the closest ${minGap(e).toFixed(1)}px from the edge`);
const caret = await p.locator('.fold-head').first().evaluate(h => { const c = h.querySelector('.fold-chev svg').getBoundingClientRect(), t = h.querySelector('.fold-title').getBoundingClientRect(); return { dy: (c.top + c.height / 2) - (t.top + t.height / 2), w: c.width }; });
ok(Math.abs(caret.dy) <= 2 && caret.w >= 20, `#26 the fold caret is ${caret.w}px and ${caret.dy.toFixed(1)}px from the title's centre`);
const vid = await p.locator('.pay-id input[type=text]').first().evaluate(el => {
  const cs = getComputedStyle(el), cv = document.createElement('canvas').getContext('2d'); cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return { w: Math.ceil(cv.measureText(el.placeholder || el.value).width), room: Math.floor(el.getBoundingClientRect().width - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), ph: el.placeholder };
}).catch(() => null);
if (vid) ok(vid.w <= vid.room, `#18 the "${vid.ph}" box: ${vid.w}px of text in ${vid.room}px`);

// #8: Date, Bank GL and Amount show whole (no ellipsis), the ID header on one line; the Transactions Action column keeps 8px from the pane's edge
const payWhole = () => p.evaluate(() => {
  const t = document.querySelector('table.paytbl'); const cut = []; let n = 0;
  for (const tr of t.querySelectorAll('tbody tr')) for (const i of [0, 2, 3]) { const td = tr.children[i]; const v = td?.querySelector('.copycell > .v'); if (!v) continue; n++;
    const box = v.parentElement.getBoundingClientRect(), cell = td.getBoundingClientRect();
    if (v.scrollWidth > v.clientWidth + 0.5 || box.left < cell.left - 0.5 || box.right > cell.right + 0.5) cut.push(v.textContent); }
  const th = [...t.querySelectorAll('thead th')].find(h => /Customer ID/.test(h.textContent)); const lh = parseFloat(getComputedStyle(th).lineHeight) || 16;
  const lab = th.querySelector('.th-sort') || th; const tops = []; const tw = document.createTreeWalker(lab, NodeFilter.SHOW_TEXT); for (let nd; (nd = tw.nextNode());) { if (!nd.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(nd); for (const x of r.getClientRects()) if (x.width > 1) tops.push(Math.round(x.top / 4)); } const lines = new Set(tops).size;
  return { n, cut, lines };
});
const actGap = () => p.evaluate(() => { const pane = document.querySelector('.rec-tbl').closest('.tbl-wrap').getBoundingClientRect();
  return Math.min(...[...document.querySelectorAll('.rec-tbl tbody tr td.act-col')].map(td => [...td.querySelectorAll('button')].pop()).filter(Boolean).map(b => pane.right - b.getBoundingClientRect().right)); });
for (const w of [1280, 1366]) {
  await p.setViewportSize({ width: w, height: w === 1280 ? 800 : 768 }); await p.waitForTimeout(300);
  await go('Payments'); await p.waitForTimeout(300); const pw = await payWhole();
  ok(pw.n >= 6 && !pw.cut.length, `#8 Payments at ${w}: Date, Bank GL and Amount whole in ${pw.n} cells${pw.cut.length ? ' – cut: ' + pw.cut.join(', ') : ''}`);
  ok(pw.lines === 1, `Payments at ${w}: the "Vendor / Customer ID" header is on ${pw.lines} line(s)`);
  await go('Transactions'); await p.waitForTimeout(300); const ag = await actGap();
  ok(ag >= 8, `Transactions at ${w}: the last Action button is ${ag.toFixed(1)}px from the table pane's edge`);
}
await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(300); await go('Payments'); await p.waitForTimeout(300);

console.log('Month End');
await go('Month End'); await p.waitForTimeout(300);
// v9.31: the date input sits in an Orion text field like the text boxes; the field's box (::before) carries the fill, line and corner
const dt = await p.locator('input[type=date]').first().evaluate(el => { const box = x => { const fld = x.closest('.s4-text-field'); return fld ? getComputedStyle(fld, '::before') : getComputedStyle(x); }; const a = box(el), f = box(document.querySelector('.s4-text-field > input[type=text]') ?? document.querySelector('input[type=text]')); return { bg: a.backgroundColor === f.backgroundColor, line: a.borderTopStyle === 'none' || a.borderTopWidth === '0px' ? 'transparent' : a.borderTopColor, r: a.borderTopLeftRadius }; });
ok(dt.bg && /0\)$|transparent/.test(dt.line) && dt.r === '8px', `#21 the Closing Day picker is an Orion field (filled like the text boxes, no outline, ${dt.r} corner)`);
const empty = await p.locator('.amt-empty').first().evaluate(el => { const s = getComputedStyle(el); return { style: s.borderTopStyle, w: s.borderTopWidth, bg: s.backgroundColor }; });
ok(empty.style !== 'dashed' && empty.w === '0px' && !/, 0\)$|transparent/.test(empty.bg), `#23 an empty amount is a quiet filled placeholder (border ${empty.w} ${empty.style}, ${empty.bg})`);
// #15: in every sentence on the page the amount's box ends at its digits (no ")" reserve), and where the next character is on the same line it
// follows like a word. Checked on each company (the ";" case shows where the SAP Cleared Balance is entered).
const inline = () => p.evaluate(() => {
  const res = [];
  for (const bEl of document.querySelectorAll('b')) {
    const a = bEl.querySelector(':scope > .amt'); if (!a) continue;
    const v = a.querySelector('.v').getBoundingClientRect(), br = a.getBoundingClientRect();
    const o = { tail: br.right - v.right - 9 }; // the box's own padding + border is 9px; anything more is a reserve
    const next = bEl.nextSibling;
    if (next && next.nodeType === 3 && /\S/.test(next.textContent)) { const r = document.createRange(); const i = next.textContent.search(/\S/); r.setStart(next, i); r.setEnd(next, i + 1); const q = r.getBoundingClientRect(); if (Math.abs(q.top - v.top) < 6) o.gap = q.left - v.right; }
    res.push(o);
  }
  return res;
});
// enter a SAP Cleared Bank Balance on 1279, so the sentence goes on after the amount ("…add up to X; with the cleared balance that is Y")
await p.locator('#tie-sapclr').fill('400,000.00'); await p.keyboard.press('Tab'); await p.waitForTimeout(500);
ok(/; with the cleared balance that is/.test(await p.getByTestId('book-suggest').innerText()), 'the book sentence goes on after the first amount');
let all = [];
for (const code of ['1279', '1391', '1320', '1280']) { await co(code); all = all.concat(await inline()); }
const gaps = all.filter(x => x.gap !== undefined).map(x => x.gap);
ok(all.length > 0 && all.every(x => x.tail <= 1), `#15 ${all.length} amounts in sentences end at their digits (no ")" reserve)`);
ok(gaps.length > 0 && gaps.every(x => x <= 8), `#15 the next character follows like a word: ${gaps.map(x => x.toFixed(1)).join(', ') || 'none on the same line'}px (a space is about 4)`);
await co('1279');
await p.locator('.tie-head', { hasText: 'Not in SAP' }).first().click(); await p.waitForTimeout(400);
e = await edges();
ok(e.length > 0 && minGap(e) >= 8, `reconciling items: ${e.length} edge boxes, the closest ${minGap(e).toFixed(1)}px from the edge`);

console.log('Settings');
await go('Settings'); await p.waitForTimeout(300);
const box = await p.locator('label.chk input[type=checkbox], td input[type=checkbox]').first().evaluate(e => parseFloat(getComputedStyle(e).borderTopLeftRadius) / e.offsetWidth);
ok(box <= .25, `#22 Settings checkbox: corner ${Math.round(box * 100)}% of its width (a soft square, not a circle)`);

console.log('#34 a banner with a long sentence');
const flow = await p.evaluate(() => {
  const d = document.createElement('div'); d.className = 'banner bad s4-banner'; d.dataset.tone = 'error'; d.style.width = '900px';
  d.innerHTML = '<span class="banner-text"><b>Your data file is not being updated.</b> The browser stopped answering while the app was writing the last change, so it is kept in this browser only until you reconnect.</span><button class="btn sm primary">Reconnect</button>';
  document.querySelector('.main').prepend(d);
  const bb = d.querySelector('b').getBoundingClientRect(), t = d.querySelector('.banner-text'), r = document.createRange(); r.setStart(t.lastChild, 1); r.setEnd(t.lastChild, 2);
  const out = { sameLine: Math.abs(r.getBoundingClientRect().top - bb.top) < 4, btnRight: d.querySelector('button').getBoundingClientRect().right > t.getBoundingClientRect().right };
  d.remove(); return out;
});
ok(flow.sameLine && flow.btnRight, 'the sentence continues on the title\'s line, the button stays at the end');
const appSrc = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
ok((appSrc.match(/className="banner[^"]*s4-banner"[^>]*>(?!<span className="banner-text">)/g) ?? []).filter(x => !x.includes('phone-note')).length === 0, 'every banner in App.tsx wraps its title and sentence in .banner-text');

ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
console.log(fail ? `\n${fail} v9.27 check(s) FAILED` : '\nall v9.27 checks passed');
process.exit(fail ? 1 : 0);
